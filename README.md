# strix-halo-dsh

A coding agent that runs entirely on an AMD Strix Halo computer. One command installs [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) with my settings and a page for downloading local models.

![The Local models page](images/local-models.png)

## Install

```bash
curl -fsSL https://raw.githubusercontent.com/d3vmeh/strix-halo-dsh/main/install.sh | bash
```

The script checks your computer and asks before installing. To only run the check:

```bash
curl -fsSL https://raw.githubusercontent.com/d3vmeh/strix-halo-dsh/main/install.sh | bash -s -- --check
```

### Step by step

To read the script before running it, download the repo first:

```bash
git clone https://github.com/d3vmeh/strix-halo-dsh.git
cd strix-halo-dsh
less install.sh          # read it
./install.sh --check     # only check the computer
./install.sh             # install
```

You can delete the folder afterwards.

## Requirements

- Ryzen AI Max+ 395 with 128 GB of memory
- Linux 6.18.4 or newer (I use Ubuntu 26.04)
- Podman or Docker Engine (not Docker Desktop or rootless Docker)
- 1 GB of disk space, plus 6 GB for the engine and 40 to 160 GB for the models

By default Linux doesn't let the GPU use enough memory for Flash-Next. The installer checks the limit and prints the commands to raise it, which need `sudo` and a reboot.

## Usage

```bash
strix-halo-dsh
```

Open **Local models** in the left sidebar and install a model. Then choose a folder to work in and select the model in the model picker.

Press Ctrl+C to stop it. If a model was still downloading, the download continues the next time you start it.

The first message after starting or switching models takes longer because the model has to load. That's about 30 seconds for Qwen4 and up to 5 minutes for Flash-Next.

The line under the message box shows the speed of the model. Click it to open the Monitor, which also shows GPU load, memory and temperature, and lets you unload a model. If the model is in the middle of a run, the run is stopped first.

![The Monitor beside a chat](images/monitor.png)

## Models

| | Qwen3.8 Flash-Next | Qwen4 35B |
|---|---|---|
| Download | 120 GB | 40 GB |
| Generation | 77 tokens/s | 127 tokens/s |
| Prompt processing | 1,800 tokens/s | 3,100 tokens/s |
| Coding tasks solved | 25/30 | 18/30 |
| Context | 256K | 256K |
| Vision | yes | yes |

To add other models, click **Add from Hugging Face** on the Local models page and choose a popular one or paste a link. These run on llama.cpp, and I haven't tested them.

Mistral 5 Nano can be added from the terminal while Harness is not running:

```bash
strix-halo-dsh add-model nano
```

It downloads 66 GB and then appears in the model picker. It runs on Halogen with a package from [textiles](https://github.com/peonist-ai/textiles), a community library. `strix-halo-dsh remove-model nano` deletes it again.

Harness summarizes a chat when it reaches about 229K tokens. The speeds in the table are for one request at a time. The coding score is from ten small Python tasks with hidden tests, run three times each. Thinking is on by default, since both models only solved 12/30 without it.

## What's included

| | |
|---|---|
| [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 0.4.0-rc.2 | The agent and its web UI |
| [Lemonade](https://github.com/lemonade-sdk/lemonade) | Downloads and runs the models |
| [dsh-llm-gate](https://github.com/d3vmeh/dsh-llm-gate) | Queues requests when the model is busy |
| [dsh-context-budget](https://github.com/d3vmeh/dsh-context-budget) | Speeds up summarizing long chats by reusing the prompt cache |
| [dsh-turn-doctor](https://github.com/d3vmeh/dsh-turn-doctor) | Explains why a reply failed |
| [dsh-logbook](https://github.com/d3vmeh/dsh-logbook) | Prints warnings that Harness hides |
| [dsh-free-search](https://www.npmjs.com/package/dsh-free-search) | Web search without an API key |
| [cc-safety-net](https://www.npmjs.com/package/cc-safety-net) | Blocks destructive commands |
| [dsh-local-shelf](https://github.com/d3vmeh/dsh-local-shelf) | The Local models page |
| `plugins/dsh-monitor` | The Monitor |
| `plugins/dsh-updater` | The Update button. It asks GitHub for the latest version when Harness starts |
| `plugins/dsh-graphite` | The dark theme |

Everything is installed in `~/.local/share/strix-halo-dsh`. An existing `~/.dsh` isn't touched. Harness reports usage data to DeepSeek by default, and the start command turns that off.

## Configuration

| Variable | Default | |
|---|---|---|
| `PORT` | `3080` | Port of the web UI |
| `LEMONADE_PORT` | `13305` | Port of Lemonade |

For example, `PORT=3081 strix-halo-dsh`. Harness settings are in `~/.local/share/strix-halo-dsh/home/profiles/web/cordis.patch.yml`.

## Update

When there is a new version, **Update available** appears at the bottom of the sidebar. Click it to install the update and restart Harness. Your chats and settings are kept, and if the update fails, the version you had starts again.

Running the install command again does the same. Older installations need that once to get the button.

## Uninstall

```bash
strix-halo-dsh uninstall
```

This also deletes your chats and settings. Models from `add-model` are deleted too. The other downloaded models stay in `~/.cache/huggingface` and the engine's container image (6 GB) stays in Docker or Podman.

## Troubleshooting

**Port 3080 is in use:** another program uses it, maybe another Harness. Close it or set `PORT`.

**Lemonade is not answering:** check `~/.local/share/strix-halo-dsh/lemonade.log`.

**Mistral 5 Nano doesn't start:** the reason is at the end of `~/.local/share/strix-halo-dsh/halogen.log`.

**A model can't be installed:** run the installer with `--check` to see what's missing.

**The installer keeps failing at the same step:** delete `~/.local/share/strix-halo-dsh` and run it again. This also deletes your chats and settings.

## License

[MIT](LICENSE). The models run on [Halogen](https://github.com/peonist-ai/halogen-flash-server), which is free but closed source, and each model has its own license.

This project isn't affiliated with DeepSeek, AMD or Halogen.
