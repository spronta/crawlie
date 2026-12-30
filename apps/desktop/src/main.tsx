import { createRoot } from "react-dom/client";
import "./app/app.css";
import { Shell } from "./app/Shell";
import { set } from "./lib/store";
import { openShared } from "./lib/shared";

// The same app opens both your own sites and a map somebody sent you.
const sent = openShared();
if (sent) set(sent);
createRoot(document.getElementById("root")!).render(<Shell />);
