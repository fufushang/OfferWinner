<p align="center">
  <img src="build/icon.png" width="84" alt="OfferWinner">
</p>
<h1 align="center">OfferWinner</h1>
<p align="center"><strong>Practice explaining your decisions and testing your code.</strong></p>
<p align="center"><a href="README.md">简体中文</a> · <strong>English</strong></p>
<p align="center">
  <a href="https://offerwinner.com/en">Website</a> ·
  <a href="https://offerwinner.com/en#download"><strong>Download for Windows x64</strong></a> ·
  <a href="https://offerwinner.com/en/manual">User guide</a> ·
  <a href="LICENSE">MIT license</a>
</p>

OfferWinner is an open-source desktop app for AI-assisted interview practice. Rehearse follow-up questions about a project on your résumé, work through a coding problem, and test your solution against edge cases. After a session, review the transcript and suggested answers to decide what to practice next.

## Inside the app

<table>
  <tr>
    <th width="46%">Interview · How do you prevent duplicate orders after a timeout?</th>
    <th width="54%">Coding · What if every number in the array is negative?</th>
  </tr>
  <tr>
    <td valign="top"><img src="media/readme/interview-en.png" width="100%" alt="Interview workspace showing how to handle retries with an idempotency key and a unique constraint"></td>
    <td valign="top"><img src="media/readme/coding-en.png" width="100%" alt="Coding workspace showing a Python solution to maximum subarray sum, complexity analysis and the answer checker"></td>
  </tr>
</table>

<details>
<summary>View the dashboard, interview preparation and keyboard shortcuts</summary>

![OfferWinner dashboard with interview and written practice, materials, sessions and audio controls](media/readme/dashboard-en.png)

</details>

These Windows screenshots use a demo account and sample answers. Select an image to see it at full size.

## Features

| Workflow | What you can do |
| --- | --- |
| Interview preparation | Import a PDF, DOCX or plain-text résumé. Pair a different résumé and job description with each role. |
| Live transcription | Transcribe the microphone and system audio separately. Edit a question before submitting it or label speakers during a speakerphone interview. |
| Follow-up questions | Get an answer outline based on the current question, recent conversation and selected materials. Add a constraint without retyping the original question. |
| Coding practice | Paste a problem or submit up to three screenshots at once. Choose a language, review the code and its complexity, and run sample checks for supported exercises. |
| Session review | Enable local saving to revisit the conversation, generate an AI review, or export the session as Markdown or JSON. |

## Install on Windows

Visit the **[official download page](https://offerwinner.com/en#download)** or use either link below. Both builds run without a separate Node.js installation.

| Download | Installation |
| --- | --- |
| **[EXE installer (recommended)](https://offerwinner.com/downloads/windows-setup.exe)** | Run `OfferWinner-Setup.exe`, follow the prompts, then open OfferWinner from the Start menu. |
| [Portable ZIP](https://offerwinner.com/downloads/offerwinner.zip) | Right-click the archive, choose **Extract All**, and open `OfferWinner.exe` in the extracted folder. Keep the other files alongside it. |

The Windows builds are currently unsigned. If Windows shows a warning, verify the download source and read the [installation and security notes](https://offerwinner.com/en/manual#windows-security).

## Try your first session

1. Choose **Sign in or create an account**, then select your role and transcription language.
2. On **Home**, find **Interview**, choose **Without audio**, and select **Start interview**. You can try a text question before setting up a microphone.
3. Ask “Why use an idempotency key when placing an order?” and press <kbd>Ctrl</kbd> + <kbd>Enter</kbd>. Follow up with “What if the same key arrives with a different cart?” to see how the new constraint changes the answer.
4. For spoken practice, test both inputs under **Audio & devices**. To practice for a specific role, import your résumé under **My materials** and select it in **Interview preparation**.

**Try a coding exercise.** Select **Start test** on Home and ask for the maximum sum of a non-empty contiguous subarray. Test the solution with `[-2, 3, -1, 4, -5]` and `[-5, -2]`. The expected results are `6` and `-2`. The second case catches a common bug where the running best starts at zero.

| Default Windows shortcut | Action |
| --- | --- |
| <kbd>Ctrl</kbd> + <kbd>H</kbd> | Capture the selected display and queue the screenshot |
| <kbd>Ctrl</kbd> + <kbd>Enter</kbd> | Submit the current question or queued screenshots |
| <kbd>Ctrl</kbd> + <kbd>G</kbd> | Start a new question and clear the previous screenshots and answers |

## Services and privacy

- The client connects to [OfferWinner’s hosted service](https://offerwinner.com/en/pricing) by default. Hosted AI requires trial or paid access. The MIT license does not include API credits.
- Use recording, screenshots and AI assistance only with consent and where the interview or assessment rules allow them. Depending on your settings, audio, screenshots, conversations and selected documents may go to a hosted service or model provider. Remove sensitive information first.
- You can save sessions on your device. Generating an AI review sends relevant session content to the selected service. Anyone sharing your operating system login may also have access to local files.

## Run from source

Use **Node.js 24** if possible. The minimum version is 22.16. Install [Git](https://git-scm.com/downloads) and [Node.js](https://nodejs.org/en/download), then run these commands.

```sh
git clone https://github.com/fufushang/OfferWinner.git
cd OfferWinner
npm ci
npm test
npm start
```

On Windows, you can also run `Start.cmd` after installing dependencies. Run `npm run portable` to build a portable copy in `dist/`. The first launch or build may download the Electron runtime.

The repository contains the [Electron client](src/), [Python account service](backend/) and [website](website/). For development and self-hosting, see the [developer and upgrade notes](DEVELOPMENT.md), [account service setup](backend/BETA.md), [payment sandbox](backend/PADDLE.md) and [release security guide](SECURITY.md).

## License and contributions

Maintained by [fufushang](https://github.com/fufushang) under the [MIT license](LICENSE). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for third-party licenses. To contribute, read the [contribution guide](CONTRIBUTING.md) or [open an issue](https://github.com/fufushang/OfferWinner/issues).

## Community links

[LINUX DO](https://linux.do/)
