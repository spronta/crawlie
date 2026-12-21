// npm may acknowledge a publish before the public tarball is available.
import { readFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';

const pkg = JSON.parse(await readFile('package.json', 'utf8'));
const platforms = Object.entries(pkg.optionalDependencies);
if (platforms.length !== 4 || platforms.some(([, version]) => version !== pkg.version)) {
  throw new Error('Expected four platform dependencies pinned to ' + pkg.version);
}

await Promise.all(platforms.map(async ([name, version]) => {
  const archive = name.split('/').pop() + '-' + version + '.tgz';
  const url = 'https://registry.npmjs.org/' + name + '/-/' + archive;
  for (let i = 0; i < 40; i++) {
    const res = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(5000) }).catch(() => null);
    if (res?.ok) {
      console.log(name, version, 'available');
      return;
    }
    await wait(10000);
  }
  throw new Error('npm download unavailable for ' + name + '@' + version);
}));
