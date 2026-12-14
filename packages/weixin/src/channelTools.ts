import type {
  CallToolRequestParams,
  CallToolResult,
} from '@modelcontextprotocol/sdk/types.js'
import { CDN_BASE_URL, DEFAULT_BASE_URL, type AccountData } from './accounts.js'
import type { getConfig, sendTyping } from './api.js'
import type { sendMediaFile, sendText } from './send.js'
import { TypingStatus } from './types.js'

interface ChannelToolDeps {
  loadAccount(): AccountData | null
  getContextToken(chatId: string): string | undefined
  fileExists(path: string): boolean
  getConfig: typeof getConfig
  sendTyping: typeof sendTyping
  sendMediaFile: typeof sendMediaFile
  sendText: typeof sendText
}

function success(text: string): CallToolResult {
  return { content: [{ type: 'text', text }] }
}

function failure(text: string): CallToolResult {
  return { ...success(text), isError: true }
}

/** Resolve the account and chat context per request so reconnecting does not
 * require rebuilding the tool handlers. No polling or stdio lifecycle here. */
export function createChannelToolHandler(deps: ChannelToolDeps) {
  return async function handleChannelTool({
    name,
    arguments: args,
  }: CallToolRequestParams): Promise<CallToolResult> {
    const account = deps.loadAccount()
    if (!account) {
      return failure('WeChat not connected. Run `ccb weixin login` first.')
    }
    const baseUrl = account.baseUrl || DEFAULT_BASE_URL
    const { token } = account
    const chatId = typeof args?.chat_id === 'string' ? args.chat_id : ''

    switch (name) {
      case 'reply': {
        const text = typeof args?.text === 'string' ? args.text : ''
        if (!chatId || !text)
          return failure('Missing chat_id or text parameter.')
        const files = Array.isArray(args?.files)
          ? args.files.filter(
              (value): value is string => typeof value === 'string',
            )
          : []
        const destination = {
          to: chatId,
          baseUrl,
          token,
          contextToken: deps.getContextToken(chatId) || '',
        }
        try {
          if (files.length === 0) {
            await deps.sendText({ ...destination, text })
            return success('Message sent.')
          }
          for (const [index, filePath] of files.entries()) {
            if (!deps.fileExists(filePath))
              return failure(`File not found: ${filePath}`)
            await deps.sendMediaFile({
              ...destination,
              filePath,
              text: index === 0 ? text : '',
              cdnBaseUrl: CDN_BASE_URL,
            })
          }
          return success('Message sent with attachments.')
        } catch (error) {
          return failure(`Failed to send: ${error}`)
        }
      }
      case 'send_typing': {
        if (!chatId) return failure('Missing chat_id parameter.')
        try {
          const config = await deps.getConfig(
            baseUrl,
            token,
            chatId,
            deps.getContextToken(chatId),
          )
          if (config.typing_ticket) {
            await deps.sendTyping(baseUrl, token, {
              ilink_user_id: chatId,
              typing_ticket: config.typing_ticket,
              status: TypingStatus.TYPING,
            })
          }
          return success('Typing indicator sent.')
        } catch (error) {
          return failure(`Failed to send typing: ${error}`)
        }
      }
      default:
        return failure(`Unknown tool: ${name}`)
    }
  }
}
