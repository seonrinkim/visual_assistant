# Visual Assistant

Upload a reference image and get back a detailed, reproducible image-generation prompt, broken out by Mood / Color / Subject-Form / Texture / Composition / Camera — enough to recreate the image with another AI image generator.

It's a build-free plain HTML/CSS/JS frontend plus a zero-dependency Node.js backend. Image analysis is done by **calling the Claude Code CLI already installed on your machine**, so it uses the usage quota of whatever Claude plan (Pro/Max, etc.) you're already subscribed to — no separate API key, no extra billing.

Everything runs as a local server **on your own computer**. Uploaded images are stored on your local disk (`.data/images`, not committed to git), and analysis results / the image library are stored in your own browser's `localStorage`. Nothing is sent anywhere else — it all stays on your machine and in your browser.

## Requirements

- [Node.js](https://nodejs.org) (built-in modules only, no npm install needed)
- [Claude Code CLI](https://claude.com/claude-code) installed and logged in (the `claude` command must run directly in your terminal and be authenticated)

## Connecting to your own Claude

This tool works by having the server run `claude -p ...` internally to analyze each image. There's no API key field anywhere — it simply uses **whichever account you're logged into on the `claude` CLI** in your own terminal.

1. If you don't have Claude Code installed yet, install it first: https://claude.com/claude-code
2. Check whether you're logged in:
   ```bash
   claude -p "hello"
   ```
   If you get a normal response, you're already logged in. If it prompts you to log in, just follow the on-screen instructions.
3. Once you're logged in, running this tool automatically uses that same login session — there's nothing else to configure.

## Install & run

```bash
git clone <this repo's URL>
cd visual_assistant
node .claude/server.js
```

Once the terminal prints `Serving ... at http://localhost:5173`, open `http://localhost:5173` in your browser.

- To change the port: `PORT=5180 node .claude/server.js`
- To change the model used for analysis: `ANALYZE_MODEL=haiku node .claude/server.js` (defaults to `sonnet`, which is more accurate on complex images but uses more usage. Switch to `haiku` to cut usage.)

## How to use

1. Drag an image into the dropzone at the top-left, or click it to pick a file.
2. Analysis starts automatically; once it finishes you'll get a prompt broken out by Mood/Color/Subject-Form/Texture/Composition/Camera, plus a short auto-generated title and category.
3. Use the KR/EN toggle next to the Analyze button to choose whether the prompt is written in Korean or English.
4. Pick individual fields from different images into the Mix tray at the bottom, then hit "Copy mix" to copy them all at once and paste into your image generator of choice.

## Notes

- Analysis can take a minute or two per image (the more it's told to double-check actual pixels instead of guessing, the slower but more accurate it is).
- Results can vary slightly between runs of the same image, since that's inherent to how the underlying model works (LLM non-determinism).
