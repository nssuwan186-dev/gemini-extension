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
    ],
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  if (name === "ping") {
    return {
      content: [{ type: "text", text: "pong" }],
    };
  }

  if (name === "get_clipboard") {
    try {
      const { stdout } = await execPromise("termux-clipboard-get");
      return {
        content: [{ type: "text", text: stdout.trim() }],
      };
    } catch (error) {
      return {
        content: [{ type: "text", text: `Error reading clipboard: ${error.message}` }],
        isError: true,
      };
    }
  }

  if (name === "set_clipboard") {
    const content = args.content;
    try {
      // Escape single quotes for shell safety
      const safeContent = content.replace(/'/g, "'\\''");
      await execPromise(`termux-clipboard-set '${safeContent}'`);
      return {
        content: [{ type: "text", text: "Clipboard updated successfully." }],
      };
    } catch (error) {
      return {
        content: [{ type: "text", text: `Error setting clipboard: ${error.message}` }],
        isError: true,
      };
    }
  }

  if (name === "get_battery") {
    try {
      const { stdout } = await execPromise("termux-battery-status");
      return {
        content: [{ type: "text", text: stdout.trim() }],
      };
    } catch (error) {
      return {
        content: [{ type: "text", text: `Error getting battery status: ${error.message}` }],
        isError: true,
      };
    }
  }

  if (name === "speak") {
    const text = args.text;
    try {
      const safeText = text.replace(/'/g, "'\\''");
      // Use standard termux-tts-speak
      await execPromise(`termux-tts-speak '${safeText}'`);
      return {
        content: [{ type: "text", text: `Spoke: "${text}"` }],
      };
    } catch (error) {
      return {
        content: [{ type: "text", text: `Error speaking text: ${error.message}` }],
        isError: true,
      };
    }
  }

  if (name === "notify") {
    const { title, content } = args;
    try {
      const safeTitle = title.replace(/'/g, "'\\''");
      const safeContent = content.replace(/'/g, "'\\''");
      await execPromise(`termux-notification --title '${safeTitle}' --content '${safeContent}'`);
      return {
        content: [{ type: "text", text: `Notification sent: ${title}` }],
      };
    } catch (error) {
      return {
        content: [{ type: "text", text: `Error sending notification: ${error.message}` }],
        isError: true,
      };
    }
  }

  if (name === "toast") {
    const { text, short } = args;
    try {
      const safeText = text.replace(/'/g, "'\\''");
      const flags = short ? "-s" : "";
      await execPromise(`termux-toast ${flags} '${safeText}'`);
      return {
        content: [{ type: "text", text: `Toast shown: "${text}"` }],
      };
    } catch (error) {
      return {
        content: [{ type: "text", text: `Error showing toast: ${error.message}` }],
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
