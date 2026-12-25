# AI integration setup and usage

Stock Buddy's internal AI service supports Qwen generation and Laya typed decisions. Both are disabled unless their `*_ENABLED` setting is `true`. The application does not start model servers, download weights, or expose a public generation route.

## Qwen on this machine with Ollama

1. Install Ollama from [ollama.com/download](https://ollama.com/download) for your operating system and start the Ollama app/service.
2. Download and start the 4B model:

   ```sh
   ollama pull qwen3.5:4b
   ollama run qwen3.5:4b
   ```

3. In another terminal, confirm it is installed and test Ollama's chat endpoint:

   ```sh
   ollama list
   curl http://localhost:11434/api/chat -H "Content-Type: application/json" -d '{"model":"qwen3.5:4b","messages":[{"role":"user","content":"Reply with a greeting."}],"stream":false}
   ```

4. Set the following in `.env`:

   ```dotenv
   QWEN_ENABLED=true
   QWEN_MODE=local
   QWEN_LOCAL_URL=http://localhost:11434
   QWEN_LOCAL_MODEL=qwen3.5:4b
   ```

The Ollama client uses `POST /api/chat`; caller-provided messages and the supported generation options are passed through. Structured requests use Ollama's `format` JSON Schema field.

## Qwen with a remote compatible API

Qwen model weights do not by themselves provide a hosted inference service. Choose a hosted provider that offers an OpenAI Chat Completions compatible API and check its endpoint, model ID, authentication, parameter support, and native JSON Schema support. Follow that provider's account, pricing, and usage terms.

The remote URL is the full chat completions endpoint. For a provider that documents `/v1/chat/completions`:

```dotenv
QWEN_ENABLED=true
QWEN_MODE=remote
QWEN_REMOTE_URL=https://provider.example/v1/chat/completions
QWEN_REMOTE_MODEL=provider-required-model-id
QWEN_API_KEY=provider-secret
```

If authentication is not required, omit `QWEN_API_KEY`. Remote mode does not require Ollama configuration. Test the exact URL, model ID, and provider's documented request schema before configuring Stock Buddy. The compatible API path implemented here uses `response_format` with a JSON Schema request; a hosted endpoint that lacks it cannot serve structured calls through this integration.

The Qwen model card documents vLLM and SGLang compatible serving as well as Transformers usage. For example, a suitable GPU host can run a documented vLLM server with `pip install vllm` and `vllm serve "Qwen/Qwen3.5-4B"`; verify the installed server's hardware requirements and API capabilities before using it.

## Laya local inference server

Laya is a Python inference server, not a conventional chat API. The repository documents Python 3.10 or newer, the `laya` package, downloadable checkpoints, and an optional server extra. Install in a dedicated virtual environment on the inference host:

```sh
python -m venv .venv
# macOS/Linux
.venv/bin/python -m pip install "laya[serve]"
LAYA_HOST=127.0.0.1 .venv/bin/laya-serve
```

On Windows PowerShell, use `py -3.11 -m venv .venv`, then `\.venv\Scripts\python.exe -m pip install "laya[serve]"` and `$env:LAYA_HOST='127.0.0.1'; .\.venv\Scripts\laya-serve.exe`. The server downloads the needed Hugging Face checkpoints when first loaded. Laya documents `LAYA_DEVICE`, `LAYA_PRELOAD`, `LAYA_MODELS`, `LAYA_THREADS`, and `LAYA_API_KEY`; choose device/thread settings for the host and available memory. Preloading checkpoints increases startup and memory requirements. Bind to a trusted interface; for a separate container, configure a reachable bind address and network policy.

Test its documented endpoint using a neutral choice question:

```sh
curl http://localhost:8000/v1/systemone -H "Content-Type: application/json" -d '{"state":{"text":"A package arrived damaged."},"questions":{"category":{"type":"choice","instructions":"Which option best fits the text?","criteria":{"delivery":"Delivery issue","billing":"Billing issue"}}}}'
```

Then configure Stock Buddy:

```dotenv
LAYA_ENABLED=true
LAYA_MODE=local
LAYA_LOCAL_URL=http://localhost:8000
# Optional: a checkpoint identifier accepted by your Laya server.
LAYA_MODEL=
```

The adapter supports the documented `choice`, `score`, and `noul` question types at `POST /v1/systemone`. It preserves answer fields, probabilities, routing metadata, and token usage when returned. It does not implement separate ranking, batch, or free-text operations.

## Laya from another host

The Laya documentation describes a self-hostable server, not a first-party managed endpoint. To use it remotely, run `laya-serve` on hardware you control and make that server reachable only through a trusted network or secured reverse proxy. Set `LAYA_API_KEY` on the server and the matching `LAYA_API_KEY` in Stock Buddy when bearer authentication is required. Do not expose an unauthenticated inference server to the public internet.

```dotenv
LAYA_ENABLED=true
LAYA_MODE=remote
LAYA_REMOTE_URL=https://your-inference-host.example
LAYA_MODEL=english
LAYA_API_KEY=matching-server-key
```

The client calls `<configured URL>/v1/systemone`. Smoke-test that URL and bearer-key behavior from the backend host before using the application. There is no free hosted Laya endpoint established by this integration.

## Using the internal service

Calling modules import `createAiService` from `src/integrations/ai/ai.service` and Zod from `zod`. The service offers `generateText`, `generateStructured`, and `decide`. It does not expose a route or add default instructions. For example, a caller can provide ordinary messages:

```ts
import { createAiService } from '../integrations/ai/ai.service';

const ai = createAiService();
const reply = await ai.generateText({
  messages: [{ role: 'user', content: 'Give a one sentence description of a bicycle.' }],
  temperature: 0.2,
  max_tokens: 80
});
```

Structured generation validates the parsed model response against the caller's Zod schema:

```ts
import { z } from 'zod';

const responseSchema = z.object({ title: z.string(), count: z.number().int() });
const result = await ai.generateStructured({
  messages: [{ role: 'user', content: 'Return a title and count for three books.' }]
}, responseSchema);
// result.result has the validated { title, count } shape.
```

A Laya caller supplies its own state and decision question:

```ts
const result = await ai.decide({
  state: { item: 'A package arrived damaged.' },
  questions: {
    category: {
      type: 'choice',
      instructions: 'Which option best fits the item?',
      criteria: { delivery: 'Delivery issue', billing: 'Billing issue' }
    }
  }
});
// result.answers.category.choice and provider-supplied metadata are returned.
```

The consuming module chooses the model and decides how to respond to errors. Catch application errors such as `AI_PROVIDER_TIMEOUT`, `AI_PROVIDER_UNAVAILABLE`, `AI_PROVIDER_DISABLED`, and `AI_RESPONSE_VALIDATION_FAILED`; the service does not automatically call another model. Qwen and Laya can be enabled/configured independently, and switching local/remote mode only changes environment settings.

## Docker networking

Inside the API container, `localhost` refers to the API container. Use a Compose service name such as `http://ollama:11434` when the inference server is another Compose service, a host gateway/address when it runs on the Docker host, or a reachable DNS name for a remote server. Model weights stay on the inference host and are not bundled or downloaded by the Stock Buddy image. No model health check runs during application startup.

## Verification boundaries

Automated tests mock the provider HTTP boundary and prove request formatting, parsing, validation, retry behavior, and error handling. They do not prove that a real model server works. Real smoke tests require an installed Ollama/Laya server or a compatible remote service and are reported separately from automated test results.
