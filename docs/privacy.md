# Privacy

What memfit sends over the network, what it writes on your Mac, and how to check both. It
is written for people who run memfit and for people who review it.

**Status: developer preview.** One command makes outbound calls: `memfit pull`, which
downloads a model file. Every other command works without the network. A test keeps the
list of calls below in step with the code that decides which calls are possible.

## 1. No telemetry

memfit sends no usage data, no crash reports, no identifiers and no "check for updates"
request. Nothing is uploaded: every outbound call is a download, and no call has a request
body. A result is shared only when you open a pull request with it yourself.

## 2. Every outbound call

An outbound call is a connection to another machine. All of them go through one module,
`packages/net`; a lint rule stops every other package from opening one. A call states its
purpose, and a purpose can reach only the hosts listed for it.

| Purpose | Command | Hosts | Sent | Received |
|---|---|---|---|---|
| `model-download` | `memfit pull` | `huggingface.co`, `*.huggingface.co`, `*.hf.co` | The repository, the pinned revision and the file name of the model, in the URL; when a download is resumed, the byte range and the entity tag the server gave for the file | The model file |

`*.huggingface.co` and `*.hf.co` are the hosts the repository redirects a download to. A
redirect is followed only to a listed host, and each step is checked and logged as a call
of its own.

A call that is not in this table is refused: another purpose, another host, plain `http`
to another machine, or a URL that carries a user name or a password.

### What a call carries

- The URL, as above.
- The header `User-Agent: memfit`. It names no version, no machine and no user.
- The standard headers of the HTTP client, and `Accept-Encoding: identity`.
- Optionally `Accept`, `Range`, `If-Range` and `If-None-Match`. A request with any other
  header is refused, so a call cannot carry a cookie or a credential.
- No body.

A call never carries a prompt, a completion, a measurement, the name of your Mac or
anything read from your files.

## 3. `--offline`

With `--offline`, every outbound call is refused before a connection is opened. The command
that needed the call stops with a reason, for example:

```text
offline (--offline): refused GET https://huggingface.co/<repository>/resolve/<revision>/<file> (model-download)
```

A refusal is still written to the call log. `bench`, `plan` and every other command that
needs no download work the same with and without `--offline`.

There are three ways to turn it on:

- `memfit --offline <command>`: before the command name, for every command.
- `MEMFIT_OFFLINE=1` in the environment: for every memfit command that sees the variable.
- `memfit pull --offline`: the option of the one command that downloads.

All three do the same: nothing is downloaded, and `memfit pull` ends with the refusal above
and exit code 2. `MEMFIT_OFFLINE` is read once, when memfit starts. Unset, empty and `0` leave
memfit online, unless `--offline` is given. Any other value, such as `true`, is an error: memfit
exits with code 2 and runs no command.

The switch is in the `net` module, the only module of memfit that may open a connection to
another machine. Once it is on, nothing in the same process can turn it off. It does not cover
connections inside your Mac (§5), and it does not reach into other programs: the engine that
memfit starts, or a command you run with `memfit hold`, can make its own connections.

## 4. The call log

Every outbound call that memfit makes or refuses is one line in
`~/.memfit/logs/net.jsonl`. The directory is readable by you only (mode 0700) and so is the
file (0600). If the log cannot be written, the call is not made.

A line holds: the time, the purpose, the method, the scheme, the host, the URL path, the
outcome (`response`, `error`, `refused-offline` or `refused-host`), the HTTP status, the
number of body bytes sent and received, and the duration. The exact shape is `NetCall` in
[data-contracts.md §3.9](architecture/data-contracts.md).

A line never holds the query string of the URL, a header or a body. The query string is
left out because a download host may put a signature in it.

To see what memfit contacted, oldest call first:

```sh
memfit net log              # every call
memfit net log --tail 20    # the last 20 calls
memfit net log --json       # {"calls": [...], "invalidLines": [...]}
```

`memfit net log` only reads the file and works offline. It shows every field of a line except
the schema name, with the duration rounded to a millisecond; `--json` prints each line
unchanged as an element of `calls`. A line that is not a valid `NetCall` is not shown: its line
number is reported, in `invalidLines` too, and the command exits with code 1, so an incomplete
list is never taken for a complete one. A log that does not exist yet is an empty list. The file is plain text, so
`cat ~/.memfit/logs/net.jsonl` shows the same calls.

## 5. Connections on your Mac

`memfit bench` talks to the engine it started over HTTP on `127.0.0.1`. That connection
does not leave the machine and is not in the call log. Every recipe in `recipes/` starts
its engine bound to `127.0.0.1` with a model file that is already on disk.

An engine is a separate program by other authors. memfit starts it with the arguments in
its recipe and does not control what else it does. Read the recipe and the engine's own
documentation if that matters to you.

## 6. What memfit writes on your Mac

| Where | What |
|---|---|
| The `--out` directory of `bench` (for example `results/local/`) | One record per run: the host report (chip, Mac model, core counts, memory, available memory, the GPU's memory limit, macOS version, power state, Low Power Mode and thermal state, the paths of `vmtouch` and `llama-server`, the names and memory sizes of other model servers that hold more than 1 GiB, and a note for each value that could not be read), the engine and its arguments, the model file's name, size and SHA-256, the measurements and the memory samples |
| `failures/` in the `--out` directory | One document per run whose engine ended without a result: the same host report, engine and model facts, how the engine ended, the memory samples and the last lines the engine printed to its error output |
| `journal/matrix-journal.json` and `matrix-log.jsonl` in the `--out` directory | Which matrix cells ran, in which order, and their errors |
| `~/.memfit/bench.lock` | The process id and start time of the running `bench` or `hold` |
| `~/.memfit/run/` | Filler files of the memory ballast, removed when the run or the `hold` ends. While a bench runs an engine, `engine-<pid>.json` with the engine's process id, start time and command line, removed when the engine is gone |
| `~/.memfit/parity/` | The reference output of an engine for memfit's fixed parity prompts |
| `~/.memfit/logs/net.jsonl` | The call log |
| `~/.memfit/models/` (or the `--dir` of `pull`, `import` and `models`) | The model files `pull` downloaded, one directory per model, and the links `import` made, each next to a `.digest.json` file with the SHA-256 of the file it points to. An unfinished download is in `.partial/`, next to a small file with its URL, expected SHA-256, size and the server's entity tag, and, while a pull runs, a lock file with its process id |
| The macOS Keychain (service `memfit-gateway`, account `memfit`), or `~/.memfit/gateway-token` when the Keychain cannot be used | The token of the local gateway |

- A record has no host name and no serial number. Your home directory is written as `~` in
  every field of a record, the paths of `vmtouch`, `llama-server` and the engines included.
  Records written before 2026-12-24 can still hold the full path of a tool: look
  at `host.tools` before you share one.
- Other model servers are looked up by a fixed list of program names. A record holds the
  listed name and the size, never a path, an argument, a process id or a user. A program that is
  not on the list is never written.
- The last lines of a failed engine are its own text, with your home directory written as `~`.
  Read them before you share a failure document: an engine can print a file name or a prompt.
- `memfit import --from ollama|lmstudio|hf` reads the model directory of that tool, and only
  when you run it. It looks for GGUF files, reads each one it imports to compute its
  SHA-256, and puts a symbolic link and the digest into the models directory. It copies
  nothing, changes nothing in the other tool's directory and makes no outbound call.
- `memfit models rm` and `memfit models gc` remove only entries of the models directory. A
  link is removed, never the file it points to.
- The prompts `bench` sends are generated by memfit. It reads none of your prompts, and it
  keeps no prompt and no completion in a log.
- `memfit status` shows what is there: the bench lock, leftover ballast, unfinished
  downloads, where the gateway token is (never the token) and the size of the models
  directory. It changes nothing. `memfit clean` removes leftover ballast, with the process
  that holds it in memory, and what `memfit models gc` removes. Neither makes an outbound
  call.
- `memfit clean --all` removes `~/.memfit/` and the token in the Keychain, after you type the
  name of the directory or with `--yes`. The file of an imported model stays. Your `--out`
  directories and a models directory you chose with `--dir` stay too: delete them yourself to
  remove everything memfit wrote.
