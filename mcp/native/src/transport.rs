//! Local stdio MCP transport. No network listener or background service is installed.
use std::path::PathBuf;
use rmcp::{ErrorData, RoleServer, ServerHandler, ServiceExt, model::{CallToolRequestParams, CallToolResponse, Implementation, ListToolsResult, PaginatedRequestParams, ServerCapabilities, ServerConfig, Tool}, service::RequestContext};

struct Server { store: crate::store::Store, home: PathBuf }

impl ServerHandler for Server {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(Implementation::new("float-todo", env!("CARGO_PKG_VERSION")))
            .with_instructions("Start by calling read_protocol for the Float Todo app instructions and the user’s current personal conventions. Use write_protocol only when the user asks to update those conventions, passing the revision from a fresh read. Then use list_todos for the current tasks and local time.")
    }

    async fn list_tools(&self, _: Option<PaginatedRequestParams>, _: RequestContext<RoleServer>) -> Result<ListToolsResult, ErrorData> {
        let mut result = ListToolsResult::default();
        result.tools = crate::tools::definitions();
        Ok(result)
    }

    fn get_tool(&self, name: &str) -> Option<Tool> { crate::tools::definitions().into_iter().find(|tool| tool.name == name) }

    async fn call_tool(&self, request: CallToolRequestParams, _: RequestContext<RoleServer>) -> Result<CallToolResponse, ErrorData> {
        if self.get_tool(&request.name).is_none() { return Err(ErrorData::invalid_params(format!("Unknown tool: {}", request.name), None)); }
        // Synchronous file transactions do not yield; each call completes before the next write on this current-thread runtime.
        Ok(crate::tools::execute(&request.name, &request.arguments.unwrap_or_default(), &self.store, &self.home).into())
    }
}

pub async fn run() -> Result<(), Box<dyn std::error::Error>> {
    let home = crate::paths::home_directory()?;
    let store = crate::store::Store { directory: crate::paths::data_directory(&home) };
    let service = Server { store, home }.serve(rmcp::transport::stdio()).await?;
    service.waiting().await?;
    Ok(())
}
