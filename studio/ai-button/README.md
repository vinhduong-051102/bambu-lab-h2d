# "AI tối ưu" button

The button sits left of **Slice plate** in Bambu Studio's top bar. It is compiled into Studio
(`studio/bambustudio/ai-button.patch`), so changing its look, what Studio measures or how it applies the
result means rebuilding the image.

A click (when this folder, mounted read-only at `/opt/studio-ai`, has an executable `on-click`) first opens a window: the plate, the goal, whether the settings go on that plate only (`scope: "plate"`, set on its objects) or the whole project, and the user's request (`user_request`). **Tối ưu** then:

1. Studio writes `/tmp/studio-ai/request.json`: the printer, process and filament presets, every numeric,
   on/off and choice setting of the edited process preset and of each filament preset, how Studio defines each
   of those settings (`options`: type, label, limits, choices), which filaments the current plate uses (the
   gateway picks the settings the AI may change), and each object's size, volume, bed-contact area and overhang area.
2. Studio runs `on-click /tmp/studio-ai/request.json /tmp/studio-ai/response.json` in its own process group and
   waits without blocking. A progress window lists the steps (Studio read the plate, the gateway built the
   prompt, Claude is thinking, Claude is writing, the gateway checks the answer) with the time so far, the
   number of changes Claude has written, and Claude's short analysis lines (the system prompt from `/prompt`
   asks for them before the answer, since `claude -p` never shows Claude's thinking itself). It reads them from
   `response.json.progress`, which `on-click` rewrites as it goes (`claude -p` streams its answer for that). **Ẩn** hides the window and the button brings it back; **Hủy**
   stops `on-click` and Claude.
3. `on-click` gets the setting changes from the gateway (`STUDIO_AI_URL`, default
   `http://host.docker.internal:3000/api/studio/ai-optimize`) and writes the JSON answer to `response.json`:
   - with a Claude plan fetched from the KeyVault (`/run/claude/tokens.json`, mounted from `data/secrets/claude`): it
     posts the request to `$STUDIO_AI_URL/prompt`, runs `claude -p` with that prompt and output schema (no tools, no
     settings files, 10-minute limit: a proposal that changes every setting is long) on the plans the `/prompt` answer
     names in `plan_ids`: only the plan picked for every task on the dashboard (Hệ thống → Gói Claude), or with "Tự
     động" all of them, the next one whenever a plan is out of usage. It then posts `{request, proposal}` to
     `$STUDIO_AI_URL/check`. Claude is billed to that plan.
   - without one: it posts the request to `$STUDIO_AI_URL`, and the gateway asks Claude with its `ANTHROPIC_API_KEY`.
4. Studio lists the proposed changes with their reasons, with a box for the user's opinion:
   - **Áp dụng** loads them as if they had been typed in: process changes into the edited process preset, filament
     changes into their filament preset, which Studio first opens in the Filament tab (asking about unsaved edits
     of another filament preset, as switching by hand does). They show as modified and can be reset there. Studio then runs `gateway POST studio/ai-sessions/<id>/applied`
     so the gateway knows which proposal was used, and links it to the next print it sends.
   - **Hỏi lại AI** (once the box has text) runs step 1 again with `follow_up: {session_id, comment}` in the
     request: the gateway puts the earlier proposal and the comment in the prompt.

Print history: when Studio sends a print (**Print plate** → **Send**), it runs `gateway POST prints/setup` with
the job name, the plate description of step 1 and the AI proposal applied last. The gateway keeps it until the
printer starts a job with that name, then records the print, and keeps a camera photo when it ends.

**Báo cáo in**, left of **AI tối ưu**, reports how a print came out. Studio runs `gateway GET prints?limit=30`
and shows the recorded prints with the camera photo of the selected one (fetched with
`gateway GET prints/<id>/photos/<name>`), the outcomes and problems the gateway lists, and a note box. The newest
ended print without a report is preselected. **Gửi báo cáo** runs `gateway POST prints/<id>/feedback`; the
gateway copies the report to the print's AI proposal.

`gateway <GET|POST> <path under /api> <body.json|-> <response.json>` is the small script Studio uses for those
routes. It finds the gateway from `STUDIO_AI_URL`, like `on-click`.

`on-click` and `gateway` change without a rebuild. Without `on-click`, Studio shows a "coming soon" message.

`response.json` is `{"success": true, "session_id": "...", "summary": "...", "changes": [{"key", "label", "value", "reason"}]}`,
or `{"success": false, "message": "..."}`, which Studio shows as an error.
