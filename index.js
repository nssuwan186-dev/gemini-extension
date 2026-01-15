const { Server } = require("@modelcontextprotocol/sdk/server/index.js");
const { StdioServerTransport } = require("@modelcontextprotocol/sdk/server/stdio.js");
const {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListPromptsRequestSchema,
  GetPromptRequestSchema,
  CompleteRequestSchema
} = require("@modelcontextprotocol/sdk/types.js");
const { exec } = require("child_process");
const util = require("util");
const https = require("https");
const fs = require("fs");
const path = require("path");
const execPromise = util.promisify(exec);

const server = new Server(
  {
    name: "gemini-extension-server",
    version: "1.0.0",
  },
  {
    capabilities: {
      tools: {},
      prompts: {},
      completions: {}, // Standardized to match SDK expectations
    },
  }
);

// --- Tools ---

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: "ping",
        description: "Returns 'pong' to check if the extension is working.",
        inputSchema: {
          type: "object",
          properties: {},
        },
      },
      {
        name: "get_clipboard",
        description: "Reads the current content of the system clipboard.",
        inputSchema: {
          type: "object",
          properties: {},
        },
      },
      {
        name: "set_clipboard",
        description: "Sets the content of the system clipboard.",
        inputSchema: {
          type: "object",
          properties: {
            content: {
              type: "string",
              description: "The text to copy to the clipboard.",
            },
          },
          required: ["content"],
        },
      },
      {
        name: "get_battery",
        description: "Gets the current battery status (percentage, health, plugged in).",
        inputSchema: {
          type: "object",
          properties: {},
        },
      },
      {
        name: "speak",
        description: "Speaks the provided text using the device's Text-to-Speech engine.",
        inputSchema: {
          type: "object",
          properties: {
            text: {
              type: "string",
              description: "The text to speak.",
            },
          },
          required: ["text"],
        },
      },
      {
        name: "notify",
        description: "Shows a system notification.",
        inputSchema: {
          type: "object",
          properties: {
            title: {
              type: "string",
              description: "The title of the notification.",
            },
            content: {
              type: "string",
              description: "The content/body of the notification.",
            },
          },
          required: ["title", "content"],
        },
      },
      {
        name: "toast",
        description: "Shows a short toast message on the screen.",
        inputSchema: {
          type: "object",
          properties: {
            text: {
              type: "string",
              description: "The message to display.",
            },
            short: {
              type: "boolean",
              description: "If true, shows for a short duration. Default is false (long).",
            },
          },
          required: ["text"],
        },
      },
      {
        name: "db_query",
        description: "Executes a SQL query on the master database (~/data/master_data/master.db). Use for Data Engineering and Management tasks.",
        inputSchema: {
          type: "object",
          properties: {
            sql: {
              type: "string",
              description: "The SQL command to execute.",
            },
          },
          required: ["sql"],
        },
      },
      {
        name: "db_analyze",
        description: "Performs statistical analysis on a specific table (count, average, min, max).",
        inputSchema: {
          type: "object",
          properties: {
            table: {
              type: "string",
              description: "The name of the table to analyze.",
            },
            column: {
              type: "string",
              description: "The numeric column to perform statistics on.",
            },
          },
          required: ["table", "column"],
        },
      },
      {
        name: "db_export_json",
        description: "Exports data from a table to a JSON formatted string for system interoperability.",
        inputSchema: {
          type: "object",
          properties: {
            table: {
              type: "string",
              description: "The name of the table to export.",
            },
            limit: {
              type: "number",
              description: "Number of rows to export (default 100).",
            },
          },
          required: ["table"],
        },
      },
      {
        name: "github_fetch_csv",
        description: "Downloads a CSV from GitHub and imports it into a specified SQLite table.",
        inputSchema: {
          type: "object",
          properties: {
            url: {
              type: "string",
              description: "The direct raw URL of the CSV file on GitHub.",
            },
            table: {
              type: "string",
              description: "The name of the table to import into.",
            },
          },
          required: ["url", "table"],
        },
      },
      {
        name: "erp_report",
        description: "Generates an integrated ERP report by joining Core, Operations, and Finance data.",
        inputSchema: {
          type: "object",
          properties: {
            report_type: {
              type: "string",
              description: "Type of report: 'revenue_by_guest', 'room_occupancy', or 'daily_finance'.",
            },
          },
          required: ["report_type"],
        },
      },
    ],
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;
  const DB_PATH = "/data/data/com.termux/files/home/data/master_data/master.db";

  // ... (Previous tool handlers)

  if (name === "erp_report") {
    let sql = "";
    if (args.report_type === "revenue_by_guest") {
      sql = `
        SELECT G.full_name, COUNT(B.booking_id) as total_bookings, SUM(T.amount) as total_spent
        FROM Master_Guests G
        LEFT JOIN Master_Bookings B ON G.guest_id = B.guest_id
        LEFT JOIN Master_Transactions T ON B.booking_id = T.booking_id
        GROUP BY G.guest_id;
      `;
    } else if (args.report_type === "daily_finance") {
      sql = `SELECT trans_date, category, amount, trans_type FROM Master_Transactions ORDER BY trans_date DESC LIMIT 20;`;
    } else {
      sql = `SELECT 'Invalid report type' as error;`;
    }

    try {
      const { stdout } = await execPromise(`sqlite3 -header -column ${DB_PATH} "${sql}"`);
      return { content: [{ type: "text", text: `ERP Report (${args.report_type}):\n${stdout.trim()}` }] };
    } catch (e) { return { content: [{ type: "text", text: e.message }], isError: true }; }
  }

  if (name === "github_fetch_csv") {
    const { url, table } = args;
    const tempFilePath = path.join("/data/data/com.termux/files/home/.gemini/tmp", `temp_${Date.now()}.csv`);

    return new Promise((resolve) => {
      const file = fs.createWriteStream(tempFilePath);
      https.get(url, (response) => {
        response.pipe(file);
        file.on("finish", async () => {
          file.close();
          try {
            // Import CSV to SQLite
            const cmd = `sqlite3 ${DB_PATH} ".mode csv" ".import ${tempFilePath} ${table}"`;
            await execPromise(cmd);
            
            // Data Lineage: Record the provenance of the data
            const countCmd = `sqlite3 ${DB_PATH} "SELECT count(*) FROM ${table};"`;
            const { stdout: rowCount } = await execPromise(countCmd);
            
            const lineageSql = `INSERT INTO data_lineage (table_name, source_url, row_count, status) VALUES ('${table}', '${url}', ${rowCount.trim()}, 'SUCCESS');`;
            await execPromise(`sqlite3 ${DB_PATH} "${lineageSql}"`);

            fs.unlinkSync(tempFilePath);
            resolve({
              content: [{ type: "text", text: `Successfully imported ${rowCount.trim()} rows into ${table}. Lineage recorded for transparency.` }],
            });
          } catch (error) {
            if (fs.existsSync(tempFilePath)) fs.unlinkSync(tempFilePath);
            const errorLineage = `INSERT INTO data_lineage (table_name, source_url, status) VALUES ('${table}', '${url}', 'FAILED: ${error.message.replace(/'/g, "''")}');`;
            await execPromise(`sqlite3 ${DB_PATH} "${errorLineage}"`);
            resolve({
              content: [{ type: "text", text: `Import Error: ${error.message}` }],
              isError: true,
            });
          }
        });
      }).on("error", (err) => {
        if (fs.existsSync(tempFilePath)) fs.unlinkSync(tempFilePath);
        resolve({
          content: [{ type: "text", text: `Download Error: ${err.message}` }],
          isError: true,
        });
      });
    });
  }

  // --- (Previous tool handlers wrapped in logic below for brevity in replace call) ---
  if (name === "ping") return { content: [{ type: "text", text: "pong" }] };

  // --- (Previous tools: clipboard, battery, speak, notify, toast handled here) ---
  
  if (name === "get_clipboard") {
    try {
      const { stdout } = await execPromise("termux-clipboard-get");
      return { content: [{ type: "text", text: stdout.trim() }] };
    } catch (e) { return { content: [{ type: "text", text: e.message }], isError: true }; }
  }

  if (name === "set_clipboard") {
    try {
      await execPromise(`termux-clipboard-set '${args.content.replace(/'/g, "'\\''")}'`);
      return { content: [{ type: "text", text: "Clipboard updated." }] };
    } catch (e) { return { content: [{ type: "text", text: e.message }], isError: true }; }
  }

  if (name === "get_battery") {
    try {
      const { stdout } = await execPromise("termux-battery-status");
      return { content: [{ type: "text", text: stdout.trim() }] };
    } catch (e) { return { content: [{ type: "text", text: e.message }], isError: true }; }
  }

  if (name === "speak") {
    try {
      await execPromise(`termux-tts-speak '${args.text.replace(/'/g, "'\\''")}'`);
      return { content: [{ type: "text", text: `Spoke: ${args.text}` }] };
    } catch (e) { return { content: [{ type: "text", text: e.message }], isError: true }; }
  }

  if (name === "notify") {
    try {
      await execPromise(`termux-notification --title '${args.title.replace(/'/g, "'\\''")}' --content '${args.content.replace(/'/g, "'\\''")}'`);
      return { content: [{ type: "text", text: "Notification sent." }] };
    } catch (e) { return { content: [{ type: "text", text: e.message }], isError: true }; }
  }

  if (name === "toast") {
    try {
      await execPromise(`termux-toast ${args.short ? "-s" : ""} '${args.text.replace(/'/g, "'\\''")}'`);
      return { content: [{ type: "text", text: "Toast shown." }] };
    } catch (e) { return { content: [{ type: "text", text: e.message }], isError: true }; }
  }

  // --- New Data Management Tools ---

  if (name === "db_query") {
    try {
      const { stdout } = await execPromise(`sqlite3 -header -column ${DB_PATH} "${args.sql.replace(/"/g, '""')}"`);
      return {
        content: [{ type: "text", text: stdout.trim() || "Query executed successfully (No output)." }],
      };
    } catch (error) {
      return {
        content: [{ type: "text", text: `SQL Error: ${error.message}` }],
        isError: true,
      };
    }
  }

  if (name === "db_analyze") {
    const { table, column } = args;
    const sql = `SELECT COUNT(${column}) as count, AVG(${column}) as avg, MIN(${column}) as min, MAX(${column}) as max FROM ${table};`;
    try {
      const { stdout } = await execPromise(`sqlite3 -header -column ${DB_PATH} "${sql}"`);
      return {
        content: [{ type: "text", text: `Analysis for ${table}.${column}:\n${stdout.trim()}` }],
      };
    } catch (error) {
      return {
        content: [{ type: "text", text: `Analysis Error: ${error.message}` }],
        isError: true,
      };
    }
  }

  if (name === "db_export_json") {
    const { table, limit = 100 } = args;
    try {
      const { stdout } = await execPromise(`sqlite3 -json ${DB_PATH} "SELECT * FROM ${table} LIMIT ${limit};"`);
      return {
        content: [{ type: "text", text: stdout.trim() || "[]" }],
      };
    } catch (error) {
      return {
        content: [{ type: "text", text: `Export Error: ${error.message}` }],
        isError: true,
      };
    }
  }

  throw new Error(`Tool not found: ${name}`);
});

// --- Prompts & Completion ---

server.setRequestHandler(ListPromptsRequestSchema, async () => {
  return {
    prompts: [
      {
        name: "greet",
        description: "Generates a greeting message based on style.",
        arguments: [
          {
            name: "style",
            description: "The style of the greeting (e.g., formal, casual).",
            required: true,
          },
        ],
      },
    ],
  };
});

server.setRequestHandler(GetPromptRequestSchema, async (request) => {
  if (request.params.name === "greet") {
    const style = request.params.arguments?.style || "casual";
    let message = "Hello!";
    if (style === "formal") {
      message = "Good day to you, sir/madam.";
    } else if (style === "casual") {
      message = "Hey there!";
    }

    return {
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Please say: ${message}`,
          },
        },
      ],
    };
  }
  throw new Error("Prompt not found");
});

server.setRequestHandler(CompleteRequestSchema, async (request) => {
  // Check if we are completing the 'style' argument for the 'greet' prompt
  if (
    request.params.ref.type === "ref/prompt" &&
    request.params.ref.name === "greet" &&
    request.params.argument.name === "style"
  ) {
    const currentInput = request.params.argument.value.toLowerCase();
    const options = ["formal", "casual", "friendly", "official"];
    
    // Filter options based on what the user has already typed
    const filtered = options.filter(opt => opt.startsWith(currentInput));

    return {
      completion: {
        values: filtered,
      },
    };
  }
  
  return {
    completion: {
      values: [],
    },
  };
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch(console.error);
