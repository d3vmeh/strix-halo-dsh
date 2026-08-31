# strix-halo-dsh

A complete, working [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) setup for AMD Strix Halo machines (Radeon 8060S iGPU, unified memory), running local models through llama.cpp's Vulkan backend. These are the exact files from a daily-driven machine, not a theoretical guide: every timeout, ceiling, and flag in here exists because the default value failed in a specific way first.

Hardware this is tuned for: Strix Halo with 107 GB unified memory, Qwen3.8-27B (Q6 and Q4 quants) as the daily models, decode around 20 tok/s (Q6) to 29 tok/s (Q4), prefill around 70 tok/s past 100K context, and a practical context ceiling near 128K (the GPU hung near 170K). Smaller-memory Strix Halo machines can use the same structure with smaller models and lower ceilings.

## What is in here

```
bin/deepseek-local                    one-command launcher: starts the llama.cpp router (if not
                                      already running) and dsh web; only stops the router on exit
                                      if it started it, so the prompt cache survives dsh restarts
models/models.ini                     llama.cpp router presets (--models-preset): context sizes,
                                      KV cache quantization, parallel slots
dsh/settings.yaml                     dsh model routes and the timeout/retry tuning (commented)
dsh/profiles/web/cordis.patch.yml     plugin configuration (concurrency gate, context budget)
dsh/profiles/web/package.json         the web profile: which plugin bundles are mounted
dsh/agent-presets/local/agent.cordis.yml   agent preset with an earlier compaction threshold
```

## Why the non-default values (the short version)

| Setting | Value | Why |
|---|---|---|
| `streamIdleTimeoutMs`, `timeoutMs` | 7200000 | A 100K+ prompt prefills for many minutes before the first token; the 5 minute defaults kill the turn first |
| `retryPolicy` without `TIMEOUT` | maxRetries 1 | A timeout retry re-sends the whole prompt; five retries meant half an hour lost |
| llama.cpp `parallel = 2` + `kv-unified = true` | in models.ini | Lets a subagent and the main agent hold separate prompt caches |
| dsh-llm-gate `maxConcurrent: 2` | in the patch | Matches the two slots; a request beyond the slots would silently receive zero bytes until Node's own HTTP timer killed it |
| dsh-context-budget ceiling 110000 | in the patch | The GPU hung near 170K context; 110K warns well before danger and before prefill costs half an hour |
| compaction `thresholdRatio 0.45` | in the preset | The declared 256K window is not practical; compact while re-prefill is still affordable |

Longer explanations live in each plugin's README and the discussions linked below.

## Install on a fresh machine

1. Build llama.cpp with Vulkan: `cmake -B build-vulkan -DGGML_VULKAN=ON && cmake --build build-vulkan -j` in your llama.cpp checkout. On gfx1151, Vulkan (RADV) outperformed ROCm in our testing; independent benchmarks agree ([soothill.io](https://www.soothill.io/blog/2026/08/09/deepseek-v4-flash-vulkan-rocm-strix-halo/), [kyuz0's toolboxes](https://github.com/kyuz0)).
2. Download your models (GGUF) and edit every model path in `models/models.ini` to match (including `spec-draft-model` where a preset uses speculative decoding). Add or remove preset sections freely; the launcher passes the whole file to the router.
3. Copy the files into place:
   ```
   mkdir -p ~/bin ~/models ~/.dsh/.agent-presets
   cp bin/deepseek-local ~/bin/ && chmod +x ~/bin/deepseek-local
   cp models/models.ini ~/models/
   cp dsh/settings.yaml ~/.dsh/
   cp -r dsh/agent-presets/local ~/.dsh/.agent-presets/
   ```
   Edit the `LLAMA_DIR` line in `~/bin/deepseek-local` to your llama.cpp checkout.
4. Install the plugins into the web profile (creates `~/.dsh/profiles/web/` on first use; needs pnpm on PATH):
   ```
   npx @deepseek-ai/dsh plugin --profile web add dsh-llm-gate
   npx @deepseek-ai/dsh plugin --profile web add dsh-context-budget
   npx @deepseek-ai/dsh plugin --profile web add dsh-turn-doctor
   npx @deepseek-ai/dsh plugin --profile web add dsh-logbook
   cp dsh/profiles/web/cordis.patch.yml ~/.dsh/profiles/web/
   ```
   (`dsh/profiles/web/package.json` in this repo shows the intended end state with published npm versions, if you prefer to write it directly.)
5. Give dsh the router's API key (the launcher starts llama-server with `--api-key local-llama`): either put `LLAMACPP_API_KEY=local-llama` in `~/.dsh/.env`, or enter it later on the web UI's Models page. Without it every model call gets a 401.
6. Adjust the model ids: `settings.yaml` routes, `models.ini` sections, and the `agent-default-model` at the bottom of settings.yaml must agree with each other and with your downloaded files.
7. Run `~/bin/deepseek-local` and open http://127.0.0.1:3080.

## The plugins in this setup

All open source (MIT), built against this exact machine's failure modes:

- [dsh-llm-gate](https://github.com/d3vmeh/dsh-llm-gate): queues model requests so the router's slots are never oversubscribed
- [dsh-context-budget](https://github.com/d3vmeh/dsh-context-budget): measures your real prefill speed and warns before context gets expensive or dangerous
- [dsh-turn-doctor](https://github.com/d3vmeh/dsh-turn-doctor): when a turn fails, names the layer that killed it and the setting to change
- [dsh-logbook](https://github.com/d3vmeh/dsh-logbook): /logs command and stderr exporter, since dsh otherwise shows plugin logs nowhere
- Also available, not installed here: [dsh-fetch-timeouts](https://github.com/d3vmeh/dsh-fetch-timeouts) (needed for Ollama/LM Studio backends, not llama.cpp, which sends keepalive pings) and [dsh-model-pin](https://github.com/d3vmeh/dsh-model-pin) (allow-list model pinning for machines that hold one model at a time)

## Notes and caveats

- The `local-llama` value in the launcher is a localhost-only API password for the router, not a secret; change it if you like.
- The agent preset (`agent.cordis.yml`) is a copy of dsh's shipped `standard` preset plus the compaction `modelPolicies` edit, against dsh 0.1.1-rc.2; after a major dsh upgrade, re-copy the shipped preset and re-apply the edit.
- amdgpu on this hardware hung reliably near 170K context (ring timeout); the 110K budget ceiling is the guard. If you raise it, raise it slowly.
- Session logs land in `~/.dsh/sessions/`; nothing in this repo touches credentials.

## License

MIT
