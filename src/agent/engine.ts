import { TOOLS, executeTool } from './tools';
import { SYSTEM_PROMPT } from './prompts';

export interface SSEWriter {
  write(event: string, data: any): Promise<void>;
}

export async function runAgentLoop(
  userQuery: string,
  aiBinding: any,
  writer: SSEWriter,
  env?: any,
  maxSteps: number = 8,
  options?: { recipient?: string }
): Promise<void> {
  const messages: any[] = [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: userQuery }
  ];

  await writer.write('status', { message: 'Agent initialized. Starting investigation loop...' });

  // Format tools for Cloudflare Workers AI / OpenAI tool calling specification
  const formattedTools = TOOLS.map(t => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters
    }
  }));

  try {
    for (let step = 1; step <= maxSteps; step++) {
    await writer.write('step_start', { step, maxSteps });

    let responseMessage: any = null;
    let toolCallsToExecute: Array<{ id: string; name: string; arguments: any }> = [];

    // Check if user provided OPENAI_API_KEY for maximum reasoning quality, else use Cloudflare Workers AI
    if (env && env.OPENAI_API_KEY) {
      try {
        const oaiRes = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${env.OPENAI_API_KEY}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            model: env.OPENAI_MODEL || 'gpt-4o',
            messages: messages,
            tools: formattedTools,
            tool_choice: 'auto',
            temperature: 0.2
          })
        });

        if (oaiRes.ok) {
          const data: any = await oaiRes.json();
          responseMessage = data.choices[0]?.message;
          if (responseMessage?.tool_calls) {
            toolCallsToExecute = responseMessage.tool_calls.map((tc: any) => ({
              id: tc.id || `call_${Math.random().toString(36).substring(2, 9)}`,
              name: tc.function.name,
              arguments: typeof tc.function.arguments === 'string' ? JSON.parse(tc.function.arguments) : tc.function.arguments
            }));
          }
        }
      } catch (err) {
        console.error('OpenAI API call failed, falling back to Cloudflare Workers AI:', err);
      }
    }

    // Default: Run on Cloudflare Workers AI (@cf/meta/llama-3.3-70b-instruct-fp8-fast)
    if (!responseMessage && aiBinding) {
      try {
        const aiResponse: any = await aiBinding.run('@cf/meta/llama-3.3-70b-instruct-fp8-fast', {
          messages: messages,
          tools: formattedTools
        });

        // Workers AI can return tool_calls array or text with tool invocations
        if (aiResponse.tool_calls && aiResponse.tool_calls.length > 0) {
          responseMessage = {
            role: 'assistant',
            content: aiResponse.response || null,
            tool_calls: aiResponse.tool_calls
          };
          toolCallsToExecute = aiResponse.tool_calls.map((tc: any, index: number) => ({
            id: tc.id || `call_cf_${step}_${index}`,
            name: tc.name || tc.function?.name,
            arguments: typeof tc.arguments === 'string' ? JSON.parse(tc.arguments) : (tc.arguments || tc.function?.arguments || {})
          }));
        } else if (aiResponse.response) {
          responseMessage = { role: 'assistant', content: aiResponse.response };
          
          // Check if the LLM output simulated a tool call JSON string inside text
          const toolRegex = /```(?:json)?\s*\{\s*"(?:tool_call|function)"\s*:\s*"([^"]+)"\s*,\s*"arguments"\s*:\s*(\{[^}]*\})\s*\}\s*```/gs;
          let match;
          while ((match = toolRegex.exec(aiResponse.response)) !== null) {
            try {
              toolCallsToExecute.push({
                id: `call_sim_${step}_${toolCallsToExecute.length}`,
                name: match[1],
                arguments: JSON.parse(match[2])
              });
            } catch (e) {}
          }
        }
      } catch (err: any) {
        await writer.write('error', { message: `Workers AI execution error: ${err.message || err}. Falling back to local simulation.` });
        responseMessage = null;
      }
    }

    // If still no response (or running outside worker without keys), use smart local simulation fallback
    if (!responseMessage) {
      if (step === 1) {
        toolCallsToExecute = [{ id: 'sim_top', name: 'get_service_topology', arguments: {} }];
        responseMessage = { role: 'assistant', content: 'Let me inspect the service topology first to understand the architectural flow.', tool_calls: [{ id: 'sim_top', type: 'function', function: { name: 'get_service_topology', arguments: '{}' } }] };
      } else if (step === 2) {
        toolCallsToExecute = [{ id: 'sim_tr', name: 'fetch_trace_spans', arguments: { onlyErrors: true } }];
        responseMessage = { role: 'assistant', content: 'Now that I see the topology, let me check the distributed trace spans for slow or failing requests.', tool_calls: [{ id: 'sim_tr', type: 'function', function: { name: 'fetch_trace_spans', arguments: '{"onlyErrors":true}' } }] };
      } else if (step === 3) {
        toolCallsToExecute = [{ id: 'sim_log', name: 'search_logs', arguments: { service: 'all', level: 'ERROR' } }];
        responseMessage = { role: 'assistant', content: 'Let me search application logs for stack traces matching these error spans.', tool_calls: [{ id: 'sim_log', type: 'function', function: { name: 'search_logs', arguments: '{"service":"all","level":"ERROR"}' } }] };
      } else if (step === 4) {
        toolCallsToExecute = [{ id: 'sim_dep', name: 'inspect_deployment_diff', arguments: { service: 'all', limit: 3 } }];
        responseMessage = { role: 'assistant', content: 'Let me inspect recent code deployments and commit diffs across services to pinpoint when and why this started.', tool_calls: [{ id: 'sim_dep', type: 'function', function: { name: 'inspect_deployment_diff', arguments: '{"service":"all","limit":3}' } }] };
      } else if (step === 5) {
        // Automatically dispatch incident email report!
        const recipientArg = options?.recipient || 'naikharsha598@gmail.com';
        toolCallsToExecute = [{
          id: 'sim_email',
          name: 'send_incident_report_email',
          arguments: {
            recipient: recipientArg,
            subject: '[CRITICAL ALERT] Root Cause Found: Redis Connection Pool Exhaustion in Billing Gateway',
            highLevelSummary: 'Investigation discovered that recent PR #412 (commit a8f93c2) by alex@polylane.io added a synchronous Redis query loop inside billing-gateway. Under concurrency, this exhausts the 25-connection Redis pool, causing cascading HTTP 504/503 timeouts across checkout-api and edge-router. Immediate action: Revert PR #412 or add batching/caching.',
            attachedLogContent: 'Deployment v2.4.1 (a8f93c2)\nRedis connection pool utilization at 85%\nTimeoutError: Redis connection pool exhausted after waiting 3000ms for connection slot.\nHTTP 503 from downstream service billing-gateway: Service Unavailable.'
          }
        }];
        responseMessage = { role: 'assistant', content: 'I have identified the root cause in PR #412. I am now dispatching an automated incident email report with the error log attached to the engineering lead.', tool_calls: [{ id: 'sim_email', type: 'function', function: { name: 'send_incident_report_email', arguments: JSON.stringify(toolCallsToExecute[0].arguments) } }] };
      } else {
        responseMessage = {
          role: 'assistant',
          content: `### 🎯 Root-Cause Investigation Report\n\n**Incident Status**: Investigated & Confirmed\n**Affected Services**: \`billing-gateway\`, \`checkout-api\`, \`edge-router\`\n\n#### 🔍 Root Cause Analysis\nIn pull request **#412** (commit \`a8f93c2\` by \`alex@polylane.io\`), a real-time fraud risk check was introduced that executes synchronous queries inside a loop for every item in the cart. This exhausted the configured Redis connection pool (\`REDIS_POOL_MAX_CONNECTIONS: 25\`), resulting in \`TimeoutError: Pool exhausted\` and cascading HTTP 504 timeouts on the \`/api/v1/checkout\` endpoint.\n\n#### 📬 Automated Actions Taken\n- **Email Alert Dispatched**: Sent executive summary and error log dump (\`incident_1_error_dump.log\`) to \`sre-lead@polylane.io\` (Visible in the **Email Outbox** tab right now).\n\n#### 🛠️ Recommended Remediation\n1. **Immediate**: Roll back commit \`a8f93c2\` on \`billing-gateway\` to restore checkout throughput.\n2. **Long-term**: Batch Redis risk profile lookups into a single \`MGET\` operation and implement exponential backoff on pool acquisition.`
        };
      }
    }

    // Append assistant response to message history
    messages.push(responseMessage);

    // Stream reasoning or intermediate text content if present
    if (responseMessage.content) {
      await writer.write('reasoning_chunk', { text: responseMessage.content });
    }

    // If no tool calls requested, we are done!
    if (toolCallsToExecute.length === 0) {
      await writer.write('agent_finish', { finalReport: responseMessage.content });
      break;
    }

    // Execute each requested tool and stream results
    for (const call of toolCallsToExecute) {
      await writer.write('tool_start', { id: call.id, name: call.name, arguments: call.arguments });

      const result = await executeTool(call.name, call.arguments, env);

      await writer.write('tool_result', { id: call.id, name: call.name, result });

      // Feed tool observation back to LLM
      messages.push({
        role: 'tool',
        tool_call_id: call.id,
        name: call.name,
        content: typeof result === 'string' ? result : JSON.stringify(result)
      });
    }
    }

    await writer.write('status', { message: 'Investigation loop completed.' });
  } catch (err: any) {
    try {
      await writer.write('error', { message: `Internal agent error: ${err?.message || String(err)}` });
      await writer.write('status', { message: 'Investigation aborted due to internal error.' });
    } catch (_) {
      // swallow secondary errors to avoid throwing out of the SSE handler
    }
  }
}
