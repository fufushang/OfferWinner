# OfferWinner 更新记录

## [1.14.6] - 2026-12-08

- Show live progress and localized results beside each Tencent Meeting audio check. Device acquisition now times out and releases any stream that arrives late.

## [1.14.5] - 2026-12-08

- Deliver coding answers and live captions through the signed-in account and the managed server.

## [1.14.4] - 2026-12-08

- Keep the latest interviewer caption visible beside the answer and let users edit it before submitting.
- Show sound levels and recent activity for each audio input, with separate reconnect controls.
- Make the answer source explicit, preserve saved credentials when settings fields are left blank, and correct common Chinese recognition errors for hash-table terminology.

## [1.12.1] - 2026-12-06

- Opening another copy of the desktop assistant restores and focuses the existing workspace for the current user.

## [1.12.0] - 2026-12-06

- LeetCode screenshot solutions follow the visible editor language and entry-point signature, with the desktop preference as fallback.
- Chinese captions correct the collection term 元素 and join it across recognition segments on the same input.

## [1.11.0] - 2026-12-05

- Added separate Tencent Meeting signal checks for the selected microphone and interviewer audio input.
- Chinese live captions preserve 遍历 in algorithm terminology and join 不同 across recognition segments on the same channel.

## [1.10.0] - 2026-12-05

- Windows screenshot Solve now keeps the source pages when a spoken follow-up arrives and the text box is empty. Screenshot review includes finalized speech received since the preceding submission, including speech that arrived while its answer was streaming.
- Windows 1.9.0 live transcription acceptance used two independent software audio sources and Deepgram nova-2. All 55 words across six synthesized English sentences matched. In the simultaneous baseline, microphone and system audio produced first captions after 1.553 s and 1.930 s, and final captions 1.073 s and 1.707 s after speech ended. Both connections reopened within 4.424 s after a controlled disconnect and transcribed the sentences played during the outage. Physical USB removal and noisy human speech remain unverified.

