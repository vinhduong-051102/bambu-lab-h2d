# Embedded Bambu Studio

The dashboard embeds the real Bambu Studio app. It runs in its own container ([linuxserver/bambustudio](https://docs.linuxserver.io/images/docker-bambustudio/)) and is streamed to the browser. Models are sliced and printed **from Studio itself**; the gateway only streams it and sends files into it. The gateway does not upload or start print jobs.

Without this setup, the **Bambu Studio** card stays hidden.

## Setup

1. Build and start the container:
   ```bash
   docker compose -f docker-compose.studio.yml up -d --build
   ```
   The image is linuxserver/bambustudio with Bambu Studio rebuilt from source, to add the **AI tối ưu** button (see [AI tối ưu button](#ai-tối-ưu-button)). The first build takes one to several hours and needs about 10 GB of RAM for Docker and 20 GB of disk. Later builds reuse the compiled dependencies, and a BuildKit cache (ccache) of Studio's own sources, so changing a patch only recompiles the files it touches. `docker builder prune` clears both.
   Studio is then served on port **3100** (HTTP) and **3101** (HTTPS, self-signed certificate). Its settings live in `data/studio/config`, and files sent to it go to `data/studio/imports`.
2. Add the following to `.env`, then restart the gateway:
   ```env
   STUDIO_URL=https://<gateway host LAN IP>:3101/
   STUDIO_IMPORT_DIR=./data/studio/imports
   STUDIO_USER=admin
   STUDIO_PASSWORD=<password>
   ```
   - `STUDIO_URL` is loaded by the **browser**, so use an address every dashboard user can reach. Use HTTPS: browsers only let the stream decode video on secure pages, and `localhost` is the only plain-HTTP exception. `http://localhost:3100/` is enough if the dashboard is only used on this machine.
   - `STUDIO_USER` and `STUDIO_PASSWORD` turn on basic auth for the stream. Docker Compose reads them from the same `.env`. Run `docker compose -f docker-compose.studio.yml up -d` again after you change them.
3. The first time, open the Studio URL in its own tab (**↗ Tab mới**) and accept the self-signed certificate warning, then log in. After that the embedded frame loads too.

## Use

1. **Send the model in.** Studio runs in a container, so its file dialogs can't see your computer. On the dashboard, use **📤 Gửi file vào Studio** to send `.3mf`, `.stl`, `.obj`, `.step` or `.stp` files. They are saved to `/imports` inside Studio, and an existing name gets a ` (2)` suffix. You can also drag files onto the Studio stream; those land in `/imports` too.

   STL files sent from the dashboard are repaired on the way in, since Studio's own **Fix model** only exists on Windows. The gateway welds the mesh, removes faces that collapsed to a line or point and duplicate faces, flips faces that point against their neighbours, turns closed parts that are inside out, and closes holes it can fill safely. When it changed anything, the file as sent is kept in `/imports/.originals`, and the dashboard shows what was fixed. A repair that would leave more open or non-manifold edges than the file had is dropped, and the file is imported as sent. The gateway doesn't resolve self-intersections or non-manifold edges, and it doesn't repair STL files over 200 MB, other formats, or files dragged onto the stream.
2. **Open it in Studio:** **▶ Mở Studio**, then **File → Import** (or **Open project** for a `.3mf`), and choose the `/imports` folder.
3. **Slice and print from Studio:** **Slice plate**, then **Print plate**.

If you close Studio's window (✕), it starts again after a few seconds (`studio/labwc-autostart`). You can also right-click the empty desktop and pick **Bambu Studio**.

### AI tối ưu button

**AI tối ưu** sits left of **Slice plate** in Studio's top bar, on the Prepare and Preview tabs. It is part of Studio itself: `studio/bambustudio/ai-button.patch` adds it to Studio's source, and `studio/bambustudio/Dockerfile` builds the tagged Studio release (`BAMBUSTUDIO_TAG`) with it.

Load a model, then click **AI tối ưu**. A window opens first and nothing goes to the AI until **Tối ưu** is clicked. In it you pick the plate (**Bàn in**, the open one by default), the goal (balanced, surface, speed, strength or material), what the settings apply to, and type a request for the AI if you want (for example "bánh răng phải khớp trục 5 mm" or "không dùng support"). The request goes into the prompt as something to follow, and the AI says in its summary when it can't do it with settings. **Chỉ bàn in đã chọn** (the default) keeps the other plates as they are: the AI may only change process settings that Studio also keeps per object (it sends which ones; layer height, walls, infill, speeds, support, brim…), and **Áp dụng** sets them on every object of that plate, as the object list's settings do. Settings Studio keeps only for the whole project (temperatures of the bed, travel, the prime tower…) are refused in that mode. Filament presets are shared by every plate that uses them, so the AI changes one only when it must and says so. **Cả dự án** changes the process preset for every plate, as before. **Hỏi lại AI** keeps the plate, goal, scope and request chosen in the window. Studio sends the plate to the gateway, which asks Claude for process and filament settings that suit the model's shape, the filament and the nozzles. Studio lists each proposed change with its reason. **Áp dụng** applies them like a manual edit: process changes to the process preset, filament changes to one filament preset, opened in the Filament tab. They show as modified there and can be reset. Save the filament preset to keep its changes for later plates. If another filament preset has unsaved edits, Studio first asks what to do with them, as when switching presets by hand; cancelling applies only the process changes. The AI can also give single objects their own settings (brim, support, walls, infill and a few more: `OBJECT_SETTING_KEYS` in `src/domain/studio/aiOptimize.ts`), which **Áp dụng** sets on the object as the object list's settings do, and move objects that are better printed apart (small, tall or thin parts next to large flat ones) to new plates, which Studio adds and arranges. Undo takes back the object settings and the moves in one step. The process preset stays shared by every plate. **Đóng** leaves everything as it was. To get a different proposal, write what you want in the box below the list (for example "không muốn support, gỡ khó" or "cần in nhanh") and click **Hỏi lại AI**: the AI proposes again with your comment and its earlier proposal in mind. The AI never slices or prints.

Every proposal, the changes applied from it and re-ask comments are kept as JSON files in `STUDIO_AI_DATA_DIR` (default `./data/studio/ai`), one per proposal.

The AI also learns from how earlier prints came out, read from the print history (`src/domain/prints/printLessons.ts`): the settings Studio sent with each print and how it came out. That is the report (**Báo cáo in** in Studio, or the dashboard's), else Claude's review of its timelapse, whether or not it was chosen for later prints, else what the printer said. The 300 newest prints are read, and the prompt gets two sections:

- **Setting đã in tốt trên máy này**: the prints that came out well with the same process preset, the same materials (only the filaments the plate uses) and the same nozzles. For each main process setting, each setting an object can keep, and the main filament's temperatures, fans, flow and volumetric speed, the value most of those prints used, where it differs from the current one. A setting the good prints disagree on (no value used by more than half) is left out. Each line says how many good prints used the value, which one last did, the other values used, and the reported prints with a problem that used it too. A print only the printer says stopped is not counted as one with a problem: it is as often cancelled by hand. When one plate printed with its objects' own values (the plate scope of "AI tối ưu"), those count. The AI starts from these values and moves away from them only for a reason of this plate, so it stops working the same changes out of Bambu's preset again on every plate with a different number each time.
- **Model này đã in trước đây**: the earlier prints of this plate's models with the same nozzles, at most six, newest first. A model is known by its name without what copies and repairs add (`Plate03_fixed(1).stl` is `Plate03`) and by its size within 5 % whichever way it lies. Each print shows its filament, how it came out, the defects reported on those objects, the note, the timelapse review, and the settings it printed with that differ from now.

The AI is told the user's report counts most, a timelapse review is Claude guessing through a distant camera, "in xong" only says the print ran to the end, and a single failure may have had another cause. A report given in Studio's **Báo cáo in** is copied to the newest print made with that proposal, as the dashboard's report is copied to the proposal.

Proposals whose timelapse review the user chose **Dùng cho lần in sau** for are still listed apart (applied, of a material in common and the same nozzles), with what was changed (value before → after), and the AI is asked to follow each piece of advice once; after a proposal that followed it is applied, the advice drops out.

#### Thành phần của mẫu (parts of a model)

The AI also compares the plate's models with earlier prints part by part: a thin wall like this one printed well with these settings, a bridge like that one sagged. Studio only sends numbers about each object (size, volume, surface, base and overhang area, after its turn and scale on the plate), so the gateway finds the mesh by the object's name in Studio's import folder (`Plate03_fixed(1).stl` → `Plate03.stl`; STL first). An object with no file of its own name (a CAD plate sent as one project, its objects called `base`, `front_panel`…) is looked for inside the project 3MFs there, newest first, by the names Studio keeps in `Metadata/model_settings.config`; the worker then takes that object alone out of the project, with its parts (not its modifiers) and its place on the plate. The mesh worker (`mesh3d/analyze.py`, `POST /analyze` in the mesh3d container) turns and scales the mesh until it gives Studio's numbers, trying quarter turns and any turn about the plate's normal (arranging and the rotate tool turn objects by odd angles), so it is sure to measure the right mesh standing the right way, or says it couldn't match it. It then measures:

| Kind | What it is |
|---|---|
| Đế | What stands on the bed: contact area, its share of the footprint, height against width |
| Thành mỏng / Tấm mỏng | Upright walls and flat plates thinner than about two lines |
| Phần nhô | Downward faces steeper than the support angle, with their height and the gap below |
| Mặt dưới phẳng | Flat ceilings and bridges, with their span |
| Lỗ | Upright and sideways holes, diameter and depth |
| Trụ mảnh | Thin tall pillars |
| Mặt trên phẳng | Flat top surfaces |

Alike parts are kept as one with a count (four wheels, six screw holes). The worker renders the model from six sides twice, plain and with each part in its own colour, and Claude looks at both renders and the list of parts and names them ("vành mâm", "ngàm cài"), says what the model is for and what is likely to fail on each part. Measuring takes about 7 seconds, naming up to a minute or so. `PARTS_AI_MODEL` (default `claude-opus-5-5`) picks the model, through `claude -p` like the timelapse review.

An analysis is kept per file content and placement in `MODEL_ANALYSIS_DIR` (default `./data/studio/analyses`): `<key>.json`, and the renders in `<key>/views.png` and `<key>/parts.png`. The gateway measures a print's objects in the background as soon as Studio sends the print. Once a model's file leaves the import folder (**Xoá hết** there, say), its analysis is still found by the object's name and the numbers of its placement, so earlier prints keep their parts. A plate's objects are measured once per copy, the largest first, at most 12 (each new one is a Claude run to name its parts); the gateway logs (`[PARTS]`) the objects it leaves out and those with neither a file nor an analysis kept. On **AI tối ưu**, the prompt gets a section on the plate's parts (up to 12 parts): each part with its name and numbers, and up to three alike parts from earlier reported prints (similarity at least 45 %), with how they came out (the outcome, and only the reported problems that belong to that kind of part) and the settings that shape that kind of part when they were printed. The section waits at most 120 seconds (90 for Claude's names; the names are still saved when they come later), so the answer stays within Studio's wait; without it the AI answers as before.

On the dashboard, a print's detail window has a **Thành phần** section: the coloured render, the six views, Claude's names with the measured parts under each, and the parts it didn't name. **Phân tích** measures and names the print's objects (and asks Claude again when it failed last time). **Phân tích bản in cũ** on the **Lịch sử in** card does it for every object of every print sent from Studio (200 newest), one after another, with its progress; hover it for the last run's errors.

Setup: the mesh3d container (`MESH_WORKER_URL`, see [cad.md](cad.md)) with Studio's import folder mounted read-only at `/imports` and `MODEL_ANALYSIS_DIR` at `/analyses` (`docker-compose.mesh3d.yml`; recreate the container after changing them), and `STUDIO_IMPORT_DIR` set. Without them the section isn't added and the dashboard says so. Objects sent in some other way than through the import folder (dragged onto the stream into another folder, or renamed in Studio) can't be found.

### Print history

The gateway records every print, so a later print can be compared with earlier ones:

- **Settings:** when you send a print from Studio (**Print plate** → **Send**), Studio sends the gateway the presets, every process and filament setting, the filaments and the objects, plus the AI proposal you applied last, if any. The gateway pairs them with the job the printer starts under the same name. A print that wasn't sent from this Studio (from the printer screen or Bambu Handy, for example) is recorded without settings. The printer's storage doesn't keep LAN print files, so the settings can't be read back from the printer.
- **Photo:** when the print finishes or fails, the gateway keeps a shot from the printer camera, taken a few seconds after the end. Add your own photos (sharper, other angles) on the dashboard.
- **Gateway off at the end:** a print that ended while the gateway wasn't running is closed when the gateway starts again, without an end time or a camera photo. When the printer still shows that job, the print gets its outcome (**Hoàn thành** or **Lỗi**); once the printer shows another job, it is **Không rõ**, and your report says how it came out.
- **Report:** **Báo cáo in** in Studio (left of **AI tối ưu**) lists the recorded prints with the camera photo of the selected one. Choose how it came out, tick the problems you saw and add a note. The newest ended print without a report is preselected. The report is also saved on the AI proposal the print used.

The dashboard's **Lịch sử in** card lists the prints with their photos, settings and reports, takes extra photos and reports, and compares two prints side by side, highlighting the settings that differ.

Each print is a folder in `PRINT_HISTORY_DIR` (default `./data/prints`) with `record.json` and its photos. The gateway only records prints while it is running. A print it first sees already running is recorded without a start time.

### Timelapse

The printer keeps its timelapse videos in `/timelapse` on its storage (`video_<date>_<time>.mp4`, with a thumbnail in `/timelapse/thumbnail`). It only records one when **Timelapse** is ticked in Studio's send dialog. They are in the same list as the prints on the dashboard's **Lịch sử in** page. A video is paired with the print that names it (`timelapse` in the print's `record.json`, set by hand) or else with the print in the history that ended within 20 minutes of it: that print's row gets a **🎬 Video** badge (and the video's thumbnail when it has no photo), and the video plays in its detail window. A video whose print is older than the list has a row of its own, placed by when it ended, and plays in a window with a **⬇ Tải về** link. A video paired with no print isn't shown. The list reads the printer's videos when it opens, every 5 minutes, and on **↻ Làm mới**; when the printer can't be read, the prints still show with a note.

The gateway reads the printer's listing over FTPS (cached for 30 seconds) and copies a video or thumbnail to `TIMELAPSE_CACHE_DIR` (default `./data/timelapse`) the first time it is watched. The first play of a video takes a few seconds (about 0.7 MB per second from this printer), and later plays and seeking come from the copy. The cache isn't cleared automatically. The time in a video's file name is the printer's own clock (UTC+8 on this printer), so the dashboard shows the time the printer finished writing the file instead. Pairing by time needs the printer's clock to be right: in October 2026 it was 10 days and 6 hours behind, so the videos of 22-25/10 were matched to their prints by eye (the last frame against the camera photo) and named on them.

#### AI nhận xét (Claude reviews the timelapse)

The video window, and a print's detail window when its video is paired, have a **🤖 Nhờ AI xem video** button. The gateway cuts four frames from the video with its own ffmpeg (the H2D records one frame per layer with the toolhead parked, so they are the print at 25, 50 and 75 % of its height and finished) and has Claude look at them through `claude -p`: it describes the walls, the top and the base of the finished print, and answers with a summary, its guess at the outcome, the problems it saw (the same list as the print report), in which frame they started, and which settings to raise or lower next time (no numbers: "AI tối ưu" picks them from the real settings). The finished print goes at the camera's full resolution: it takes a small part of the view, and shrunk, its surface defects disappear.

Local models were tried first (Qwen3-VL 8B and 30B in Ollama, on the RTX 5070 Ti): shown a print with wavy walls and a rough top and a clean one, they could not tell them apart, and answered differently each run. Claude told them apart and said where the defects started.

The review is kept in `TIMELAPSE_CACHE_DIR/reviews/<video>.json` and is only shown at first. Under it, **✅ Dùng cho lần in sau** puts it to use: it is copied to the print (`video_review` in its `record.json`) and to the print's "AI tối ưu" proposal, and **Bỏ dùng** takes it off again (the review stays). "AI tối ưu" asks for a used review's advice to be followed. Every review, used or not, is also how "AI tối ưu" reads the print came out until the user reports (the user's own report wins).

With `TIMELAPSE_AUTO_REVIEW` (on unless set to `false`), the gateway asks for the review itself when a print it watched ends: 2, 5 and 10 minutes later it looks for the video paired with the print and, when there is one not yet reviewed, starts the review as the button does (one `claude -p` run per print; nothing happens for a print sent without **Timelapse**). It shows on the task panel like any review and is not chosen for later prints.

The printer's clock drifts (it seems to stop while the printer is off), so a video often isn't paired with its print by time. When it isn't, the video window offers the recent prints to pick from before asking for the review.

Setup: Claude Code (`claude`) installed on the gateway's machine and a Claude plan fetched from the KeyVault ([keyvault.md](keyvault.md)), as for the other Claude features. `TIMELAPSE_AI_MODEL` (default `claude-opus-5-5`) picks the model. Claude may only read the frames, in a temporary folder of their own, and runs without the user's settings, hooks or sessions. A review takes about 40 seconds; reviews run one at a time.

To turn it on, either use the Claude plans (Pro/Max subscriptions) fetched from the KeyVault or give the gateway an API key.

**With Claude plans, no API key.** Studio's container asks Claude itself with `claude -p` (Claude Code, installed in the image), billed to the plans' usage limits: the plan picked for every task on Hệ thống → Gói Claude, or with **Tự động** the plans in turn, the next one whenever a plan is out of usage (the gateway names them in its `/prompt` answer). The gateway still builds the prompt and checks the answer. Each Claude token on the KeyVault is a plan, fetched on Hệ thống → KeyVault with a code from Google Authenticator ([keyvault.md](keyvault.md)); the container reads them from `data/secrets/claude`, mounted at `/run/claude`, before each run, so it needs recreating once for the mount:

```bash
docker compose -f docker-compose.studio.yml up -d
```

The plans are for your own use: keep the stream behind `STUDIO_USER`/`STUDIO_PASSWORD` and don't let other people use the button on your subscription. Updating Claude Code means rebuilding the image (only the last layer changes).

**With an API key.** With no Claude plan fetched, add the key to the gateway's `.env` and restart the gateway:

```env
ANTHROPIC_API_KEY=<key>
STUDIO_AI_MODEL=claude-opus-5-5   # optional
```

Studio reaches the gateway at `http://host.docker.internal:3000`. If the gateway runs elsewhere, set `STUDIO_AI_URL` in `.env` and recreate the Studio container. When `GATEWAY_API_KEY` is set, Compose passes it to the container too.

The AI may change every numeric, on/off and choice setting of the process preset and of the filament presets used on the current plate, as Studio's editor offers them, at most one filament preset per proposal. Studio sends each preset whole with how it defines each setting (type, label in Studio's language, limits, choices, and whether only developer mode shows it), so which settings are open is decided only in the gateway (`src/domain/studio/aiOptimize.ts`), and changing that needs no Studio rebuild. The main process settings (`AI_SETTINGS`: layer heights, walls, shells, infill, top surface, wall generator and order, seam, ironing, bridges, wall and infill speeds, overhang slowdown, automatic supports and their gaps, brim, raft, elephant-foot and XY compensation) have Vietnamese labels and ranges tighter than Studio's. The others are checked against Studio's limits, except: developer-mode settings, settings that describe the material rather than how it prints (diameter, density, cost, shrinkage, soluble/support material, printable nozzles, recommended temperature range, softening temperature), and the prime tower position. Nozzle temperatures must stay in the filament's recommended range. A setting with one value per extruder variant takes one value (the first variant's; variants that differ are scaled by the same ratio) or one value per variant. The gateway rejects anything else before Studio sees it, and Studio's own parser checks every value again. The geometry the AI sees (size, volume, bed-contact and overhang areas) is estimated from the meshes of every object in the project, not from a slice. Studio also sends what each object already has set apart from the preset (its own settings, its parts' and modifiers', and its height ranges'), since those win over the preset when slicing. The AI sees them, compares a setting it gives an object with the object's own value, and the reason of a change ends with a note naming where such a setting keeps the old value (the objects' own values for **Cả dự án**; parts and height ranges, which the AI cannot change, in every mode). The step-by-step flow of a click is in `studio/ai-button/README.md`.

The image also applies `studio/bambustudio/popup-fixes.patch`, which fixes popups that stay on screen and stop Studio from taking clicks on Linux: the parameter tooltip, and menus that open a dialog (such as **Bind with Access Code** in the printer picker). Don't hide a stuck popup from outside the app (for example with `xdotool windowunmap`): Studio still treats it as open and ignores all input until it restarts.

To move to a new Studio release, change `BAMBUSTUDIO_TAG` in the Dockerfile, check that both patches still apply, and rebuild.

### Connecting Studio to the printer

Studio sends the job to the printer itself, so it has to be connected to it once. In the **Device** tab, add the H2D in LAN mode with its IP address and access code. Inside the container Studio can't discover the printer by broadcast, so enter the IP address by hand. Studio downloads Bambu's network plug-in on first use. The connection is saved in `data/studio/config`.

Studio and the gateway each keep their own MQTT connection to the printer.

## Opening it from another machine

A frame is only a secure page when the page around it is one too. When the dashboard itself is opened over plain HTTP from another machine (`http://<IP>:3000`), the embedded stream can't decode video, so the card opens Studio in a new HTTPS tab instead. On the Docker host (`http://localhost:3000`) it is embedded as usual.

When Studio runs on the gateway's machine, the card points it at the host the dashboard was opened with (LAN IP, Tailscale IP, `localhost`), keeping the port from `STUDIO_URL`.

To embed it from other machines too, serve both over HTTPS with Tailscale (enable **HTTPS Certificates** in the Tailscale admin console first):

```bash
tailscale serve --bg 3000                               # https://<machine>.<tailnet>.ts.net → dashboard
tailscale serve --bg --https=8443 http://localhost:3100 # https://<machine>.<tailnet>.ts.net:8443 → Studio
```

and add the Studio address to `.env`, so a dashboard opened from that name gets it:

```env
STUDIO_ALT_URLS=https://<machine>.<tailnet>.ts.net:8443/
```

## Limits

- **3D performance.** Without a GPU, the container renders OpenGL on the CPU. Large models rotate slowly. If you have an NVIDIA GPU, see the linuxserver docs for passing it to the container.
- **One session.** The container serves a single desktop. Two people who open it at the same time share the same screen.
- **Mobile.** It works, but a desktop app on a phone screen is hard to use.
- **Security.** The stream is a full desktop session inside the container. Keep it on the LAN, behind `STUDIO_PASSWORD`, and never expose ports 3100/3101 to the internet.

## API

| Method | Path | |
|---|---|---|
| GET | `/api/studio` | `{ enabled, url, importsEnabled }` |
| POST | `/api/studio/import` | `multipart/form-data` field `file`. Saves it to `STUDIO_IMPORT_DIR` and returns `{ success, name, studioPath }`. For an STL, also `repair`: what the mesh repair did (`changed`, `holes_filled`, `faces_flipped`, `degenerate_removed`, `watertight`, …, `summary`), or `{ skipped }` with the reason |
| POST | `/api/studio/ai-optimize` | Called by Studio's **AI tối ưu** button with the plate description Studio writes. Returns `{ success, session_id, summary, changes: [{ key, label, value, reason }], rejected }`; a filament change also has `target: "filament"`, `filament` (1-based) and `preset` and keeps it as a session. With `follow_up: { session_id, comment }` in the request, the earlier proposal and the comment go into the prompt. The settings earlier prints came out well with and the earlier prints of the same models go into the prompt too. 501 without `ANTHROPIC_API_KEY` |
| POST | `/api/studio/ai-optimize/prompt` | The same plate description in; `{ success, system, user, schema }` out, for `claude -p` in Studio's container. Needs no `ANTHROPIC_API_KEY` |
| POST | `/api/studio/ai-optimize/check` | `{ request, proposal }`: the plate description and the proposal from `claude -p`. Same checks and answer as `/api/studio/ai-optimize` |
| GET | `/api/studio/ai-sessions?limit=30` | Recent AI proposals, newest first, plus the `outcomes` and `issues` Studio's print report offers |
| GET | `/api/studio/ai-sessions/:id` | One proposal in full: plate, settings before, changes, re-ask comment, applied changes, print report |
| POST | `/api/studio/ai-sessions/:id/applied` | `{ changes: [{ key, value, target?, filament? }], object_changes?: [{ object, key, value }], plates?: [{ objects }] }`: what Studio loaded into the process and filament presets, set on single objects (1-based) and moved to new plates |
| POST | `/api/studio/ai-sessions/:id/feedback` | `{ outcome, issues, note }`: the print report. A new report replaces the old one; it is copied to the newest print made with the proposal |
| GET | `/api/prints?limit=50` | Print history, newest first, plus the report `outcomes`, `issues` and the `setting_labels` of the settings the AI tunes |
| GET | `/api/prints/:id` | One print: `setup` (what Studio sent: presets, all process settings, filaments with their settings, setting definitions, objects, `ai_session_id`), `photos`, `feedback` |
| POST | `/api/prints/setup` | Called by Studio when it sends a print: the plate description plus `job_name` and `ai_session_id` |
| POST | `/api/prints/:id/feedback` | `{ outcome, issues, note, defects? }`: the report on the print, also saved on its AI proposal. Each defect pins a problem down: `object` (its name on the plate), `part` (a name from "Thành phần" or the user's words), `area` (`first_layer`, `bottom_edge`, `side`, `top`, `overhang`, `support_face`, `hole`, `edge`, `thin`, `inside`, `whole`), `issue`, `severity` (`minor`, `major`, `critical`), `height_mm`, `detail`. Each defect's issue is added to `issues`; a report without `defects` (Studio's dialog) keeps the ones already saved. "AI tối ưu" reads them per object, and against alike parts of later plates. The dashboard's report form draws the plate from above to pick the object: each object's `outline` (its true shape from above, holes included, as rings in mm from the plate's corner) and `footprint` (its convex hull) and the plate's `bed_mm`, which Studio sends with the setup since the patch that added them; older prints show the objects laid out by size instead |
| POST | `/api/prints/:id/photos` | `multipart/form-data` field `file`: a JPEG, PNG or WebP photo up to 20 MB |
| GET / DELETE | `/api/prints/:id/photos/:name` | The photo, or remove it |
| GET | `/api/prints/:id/parts` | The parts measured so far on the print's objects: `{ enabled, objects: [{ name, status: missing \| pending \| done, analysis }] }`; `analysis` has `matched`, `features` (`id`, `kind`, `count`, `metrics`, `where`, `colour`, `text`), and once Claude answered `description`, `purpose`, `components: [{ name, role, features, risk }]` or `naming_error` |
| POST | `/api/prints/:id/parts` | Measures the print's objects and has Claude name their parts (again when it failed); same answer, takes up to a minute or two. 501 without the mesh worker |
| GET | `/api/studio/parts/backfill` | How far measuring the earlier prints has got: `{ enabled, running, total, done, failed, started_at, finished_at }` |
| POST | `/api/studio/parts/backfill` | Measures every object of the prints sent from Studio, one after another (202, then poll GET) |
| GET | `/api/studio/parts/:key/:image` | A render of an analysis: `views.png` or `parts.png` |
| GET | `/api/timelapse?refresh=1` | Timelapse videos on the printer, newest first: `{ name, size, ended_at, name_time, has_thumbnail, print }`, where `print` is the paired print or null. `refresh=1` skips the 30-second listing cache |
| GET | `/api/timelapse/:name` | The video, copied from the printer on first view. Answers `Range` requests (206) |
| GET | `/api/timelapse/:name/thumbnail` | The printer's thumbnail of the video (JPEG) |
| GET | `/api/timelapse/:name/review` | The local AI's review of the video: `{ status: none \| running \| failed \| done, review?, error?, model, outcomes, issues }` |
| POST | `/api/timelapse/:name/review` | `{ print_id? }`: has Claude review the video (202, then poll GET). The review is only shown, not used yet |
| POST | `/api/timelapse/:name/review/use` | `{ print_id? }`: uses the review for later prints: saved on the print (the one it was made for, or `print_id`) and its AI proposal |
| DELETE | `/api/timelapse/:name/review/use` | Stops using the review for later prints; the review itself stays |
