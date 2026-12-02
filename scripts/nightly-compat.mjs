// Nightly compatibility run against the newest llama.cpp release (ADR 0005 §3).
// W1-13 writes the body: run the engine-llama contract test on CPU against a tiny GGUF made
// in the test, and exit non-zero when a recorded flag or API has changed.
//
// What .github/workflows/nightly-compat.yml provides before it calls this script:
//   - a hosted macOS runner (no Metal) with the workspace installed from the lockfile;
//   - the newest Homebrew `llama.cpp` on PATH (the workflow installs it, never this script);
//   - MEMFIT_REAL_ENGINE=1, the same opt-in a local run uses.
// The exit code is the result: non-zero fails the nightly job.
console.log('nightly-compat: not implemented yet (W1-13); nothing to check');
