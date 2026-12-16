"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.processEventStream = processEventStream;
exports.modelErrorNotice = modelErrorNotice;
// Only fixed Dutch texts reach the chat: no model names, URLs or provider details.
function modelErrorNotice(error) {
    const text = [error?.message, error?.description, error?.error?.message, error?.cause?.message]
        .filter((part) => typeof part === 'string').join(' ');
    const status = Number(error?.status ?? error?.httpCode ?? error?.response?.status);
    if (/invalid model name|model[^.]{0,40}(not found|does not exist|niet gevonden)|no such model|unknown model/i.test(text)) {
        return 'Er ging iets mis: het ingestelde taalmodel bestaat niet. Meld dit aan de beheerder van GovChat; die kan de modelkeuze controleren in GovChat Admin.';
    }
    if (status === 401 || status === 403) {
        return 'Er ging iets mis: de assistent mag het taalmodel niet gebruiken. Meld dit aan de beheerder van GovChat.';
    }
    if (status === 429) {
        return 'Het taalmodel is op dit moment te druk. Probeer het over een minuut opnieuw.';
    }
    return 'Er ging iets mis bij het taalmodel, waardoor er geen antwoord kwam. Probeer het opnieuw. Blijft dit gebeuren, meld het dan aan de beheerder van GovChat.';
}
async function processEventStream(ctx, eventStream, itemIndex) {
    const agentResult = {
        output: '',
    };
    const toolCalls = [];
    const emittedToolCallIds = new Set();
    const activeToolCalls = new Map();
    ctx.sendChunk('begin', itemIndex);
    try {
        for await (const event of eventStream) {
            switch (event.event) {
            case 'on_chat_model_stream':
                const chunk = event.data?.chunk;
                if (chunk?.content) {
                    const chunkContent = chunk.content;
                    let chunkText = '';
                    if (Array.isArray(chunkContent)) {
                        for (const message of chunkContent) {
                            if (message?.type === 'text') {
                                chunkText += message?.text;
                            }
                        }
                    }
                    else if (typeof chunkContent === 'string') {
                        chunkText = chunkContent;
                    }
                    ctx.sendChunk('item', itemIndex, chunkText);
                    agentResult.output += chunkText;
                }
                break;
            case 'on_chat_model_end':
                if (event.data) {
                    const chatModelData = event.data;
                    const output = chatModelData.output;
                    if (output?.tool_calls && output.tool_calls.length > 0) {
                        for (const toolCall of output.tool_calls) {
                            const normalizedToolCall = {
                                tool: toolCall.name,
                                toolInput: toolCall.args,
                                toolCallId: toolCall.id || 'unknown',
                                type: toolCall.type || 'tool_call',
                                log: output.content ||
                                    `Calling ${toolCall.name} with input: ${JSON.stringify(toolCall.args)}`,
                                messageLog: [output],
                                additionalKwargs: output.additional_kwargs,
                            };
                            if (!emittedToolCallIds.has(normalizedToolCall.toolCallId)) {
                                toolCalls.push(normalizedToolCall);
                                activeToolCalls.set(normalizedToolCall.toolCallId, normalizedToolCall);
                                emittedToolCallIds.add(normalizedToolCall.toolCallId);
                                ctx.sendChunk('tool_call', itemIndex, JSON.stringify({
                                    type: 'tool_call',
                                    id: normalizedToolCall.toolCallId,
                                    name: normalizedToolCall.tool,
                                    arguments: normalizedToolCall.toolInput,
                                }));
                            }
                        }
                    }
                }
                break;
            case 'on_tool_end':
            case 'on_tool_error': {
                const toolName = event.name || event.data?.name || '';
                const toolInput = event.data?.input;
                const activeCalls = [...activeToolCalls.values()];
                const nameMatches = activeCalls.filter((call) => !toolName || call.tool === toolName);
                const candidates = nameMatches.length > 0 ? nameMatches : activeCalls;
                const matchedByInput = candidates.find((call) => toolInput !== undefined &&
                    JSON.stringify(call.toolInput) === JSON.stringify(toolInput));
                const matched = matchedByInput || (candidates.length === 1 ? candidates[0] : null);
                if (matched) {
                    activeToolCalls.delete(matched.toolCallId);
                    const isError = event.event === 'on_tool_error';
                    const result = isError
                        ? { type: 'tool_error', id: matched.toolCallId, name: matched.tool, error: String(event.data?.error?.message || event.data?.error || 'Tool execution failed') }
                        : { type: 'tool_result', id: matched.toolCallId, name: matched.tool, output: typeof event.data?.output === 'string' ? event.data.output : JSON.stringify(event.data?.output ?? '') };
                    ctx.sendChunk(result.type, itemIndex, JSON.stringify(result));
                }
                break;
            }
                default:
                    break;
            }
        }
    } catch (streamError) {
        for (const activeToolCall of activeToolCalls.values()) {
            ctx.sendChunk('tool_error', itemIndex, JSON.stringify({
                type: 'tool_error',
                id: activeToolCall.toolCallId,
                name: activeToolCall.tool,
                error: `Tool stream failed: ${streamError?.message || String(streamError)}`,
            }));
        }
        activeToolCalls.clear();
        // GovChat: give the user a readable reply instead of an empty answer. The
        // execution still fails, so beheerders see the real error in n8n and LiteLLM.
        const notice = modelErrorNotice(streamError);
        ctx.sendChunk('item', itemIndex, (agentResult.output ? '\n\n' : '') + notice);
        ctx.sendChunk('end', itemIndex);
        throw streamError;
    }
    ctx.sendChunk('end', itemIndex);
    if (toolCalls.length > 0) {
        agentResult.toolCalls = toolCalls;
    }
    return agentResult;
}
//# sourceMappingURL=processEventStream.js.map
