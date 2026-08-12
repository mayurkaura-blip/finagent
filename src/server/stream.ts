// Streaming helpers for the agent's text responses.

// Convert a Workers AI SSE stream into a clean UTF-8 text stream of token deltas.
// Handles two on-the-wire formats:
//   - OpenAI-style (Kimi K2): data: {choices:[{delta:{content, reasoning_content}}]}
//   - Llama-style:            data: {response: "..."}
// reasoning_content (Kimi "thinking" tokens) is intentionally dropped — we only
// surface the final answer. The trailing {"response":""} shim Kimi emits is a no-op.
export function aiSseToText(src: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  const reader = src.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = "";
  return new ReadableStream({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) {
        controller.close();
        return;
      }
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        const t = line.trim();
        if (!t.startsWith("data:")) continue;
        const data = t.slice(5).trim();
        // Close as soon as the provider signals end-of-stream. Critical: the AI
        // Gateway compat endpoint keeps the connection open after [DONE], so
        // waiting for the source to EOF would hang the Worker indefinitely.
        if (data === "[DONE]") {
          controller.close();
          reader.cancel().catch(() => {});
          return;
        }
        try {
          const j = JSON.parse(data);
          // OpenAI-style delta (Kimi). Only the answer text, not reasoning.
          const delta = j.choices?.[0]?.delta?.content;
          if (typeof delta === "string" && delta.length) {
            controller.enqueue(encoder.encode(delta));
            continue;
          }
          // Llama-style fallback.
          if (typeof j.response === "string" && j.response.length) {
            controller.enqueue(encoder.encode(j.response));
          }
        } catch {
          /* ignore keep-alive / partial frames */
        }
      }
    },
    cancel() {
      reader.cancel().catch(() => {});
    },
  });
}

// Stream a plain string in small chunks (local-dev fallback when AI is unavailable).
export function textToChunkedStream(text: string): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const tokens = text.split(/(\s+)/);
  let i = 0;
  return new ReadableStream({
    async pull(controller) {
      if (i >= tokens.length) {
        controller.close();
        return;
      }
      controller.enqueue(encoder.encode(tokens[i++]));
      await new Promise((r) => setTimeout(r, 10));
    },
  });
}

// Pass a text stream through unchanged while accumulating the full text, then
// invoke onDone(full) when the source closes. Used to persist the assistant reply.
export function captureText(
  src: ReadableStream<Uint8Array>,
  onDone: (full: string) => void,
): ReadableStream<Uint8Array> {
  const reader = src.getReader();
  const decoder = new TextDecoder();
  let full = "";
  return new ReadableStream({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) {
        onDone(full);
        controller.close();
        return;
      }
      full += decoder.decode(value, { stream: true });
      controller.enqueue(value);
    },
    cancel() {
      reader.cancel().catch(() => {});
    },
  });
}
