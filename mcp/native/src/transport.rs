//! Local stdio MCP transport. No network listener or background service is installed.
use std::path::PathBuf;
use rmcp::{ErrorData, RoleServer, ServerHandler, ServiceExt, model::{CallToolRequestParams, CallToolResponse, Implementation, ListToolsResult, PaginatedRequestParams, ServerCapabilities, ServerConfig, Tool}, service::RequestContext};

struct Server { store: crate::store::Store, home: PathBuf, instructions: String }

impl ServerHandler for Server {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(Implementation::new("todoball", env!("CARGO_PKG_VERSION")))
            .with_instructions(self.instructions.clone())
    }

    async fn list_tools(&self, _: Option<PaginatedRequestParams>, _: RequestContext<RoleServer>) -> Result<ListToolsResult, ErrorData> {
        let mut result = ListToolsResult::default();
        result.tools = crate::tools::definitions();
        Ok(result)
    }

    fn get_tool(&self, name: &str) -> Option<Tool> { crate::tools::definitions().into_iter().find(|tool| tool.name == name) }

    async fn call_tool(&self, request: CallToolRequestParams, _: RequestContext<RoleServer>) -> Result<CallToolResponse, ErrorData> {
        if self.get_tool(&request.name).is_none() {
            let name = crate::display_home::DisplayHome::new(&self.home).text(&request.name);
            return Err(ErrorData::invalid_params(format!("Unknown tool: {name}"), None));
        }
        // Synchronous file transactions do not yield; each call completes before the next write on this current-thread runtime.
        Ok(crate::tools::execute(&request.name, &request.arguments.unwrap_or_default(), &self.store, &self.home).into())
    }
}

pub async fn run() -> Result<(), Box<dyn std::error::Error>> {
    let home = crate::paths::home_directory()?;
    let store = crate::store::Store { directory: crate::paths::data_directory(&home) };
    let instructions = crate::startup_instructions::instructions();
    let service = Server { store, home, instructions }.serve(rmcp::transport::stdio()).await?;
    service.waiting().await?;
    Ok(())
}
