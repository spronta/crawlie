//! The `crawlie-mcp` command. Everything it does is in the library, which the
//! desktop app uses too.

#[tokio::main]
async fn main() {
    crawlie_mcp::serve(crawlie_mcp::Place::default()).await;
}
