#[tokio::main]
async fn main() -> anyhow::Result<()> {
    mirador::run().await
}
