# TDD AI Testing Dashboard

A Next.js dashboard for sending video recordings to an n8n workflow, browsing generated test files, and running generated Playwright specs against authorized environments.

## Features

- Upload a video from your device or select one from Google Drive.
- Browse and refresh generated files from the configured VM file server.
- View, copy, download, and share generated files.
- Inspect detected test categories and execute `.spec.ts` / `.spec.tsx` files with the Playwright runner.
- Review current and saved Playwright execution results.
- See dashboard KPIs and a locally stored activity feed.
- Use the dashboard in light or dark mode.

## Requirements

- Node.js 20.9 or later.
- npm.
- Access to the configured VM file API and the external n8n workflows used by the features you want to use.

## Getting started

1. Install dependencies:

   ```bash
   npm ci
   ```

2. Create a local environment file by copying `.env.example` to `.env.local`, then update the values for your environment. For example, in PowerShell:

   ```powershell
   Copy-Item .env.example .env.local
   ```

   See [Environment variables](#environment-variables) for details.

3. Start the development server:

   ```bash
   npm run dev
   ```

4. Open [http://localhost:3001](http://localhost:3001).

Environment variables are read when Next.js starts. Restart the dev server after changing `.env.local`.

## Environment variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_VM_API_URL` | For generated-file browsing and downloads | — | Base URL of the VM file API, without a trailing slash. The dashboard calls `GET /api/tests` and `GET /api/tests/:filename`; downloads use `GET /api/tests/:filename/download`. |
| `NEXT_PUBLIC_UPLOAD_ENDPOINT` | For uploading a local video | — | HTTP(S) endpoint that accepts the recording as `multipart/form-data`, usually an n8n production webhook URL. |
| `NEXT_PUBLIC_UPLOAD_FIELD_NAME` | No | `file` | Multipart field name used for the video binary. |
| `NEXT_PUBLIC_MAX_UPLOAD_MB` | No | `500` | Maximum local video size accepted by the dashboard, in MB. The receiving workflow/server may enforce a lower limit. |
| `NEXT_PUBLIC_PLAYWRIGHT_ALLOWED_TARGET_HOSTS` | No | — | Comma-separated hostnames to add to the Playwright target allowlist. Built-in hosts are `dt-app-v2-qa.oomnieye.com` and `aiautomationpoc.vercel.app`; this setting adds hosts rather than replacing them. Enter hostnames only, without protocol or port. |
| `TESTS_DIR` | VM server only | `./generated-tests` in `.env.example` | Example configuration for the separate VM file server; it is not read by this Next.js dashboard. |

`NEXT_PUBLIC_` values are exposed to the browser. Do not put credentials, API tokens, or other secrets in these variables.

The VM server and the referenced `vm-server/.env.example` are not included in this repository. Configure `TESTS_DIR` in the separate VM server's environment if that service uses it.

The Google Drive, video-count, Playwright-run, and saved-result webhook URLs are currently configured in the application source rather than through `.env.local`. The relevant files are listed in [Project structure](#project-structure).

## Using the dashboard

### Upload or trigger a recording

- **Google Drive:** choose a folder and video, then enter the website URL, your name, and a valid email address before sending it to the workflow.
- **Your device:** select or drag in one video, then upload it to `NEXT_PUBLIC_UPLOAD_ENDPOINT`.
- Supported local video extensions include `.mp4`, `.mov`, `.webm`, `.mkv`, `.avi`, `.m4v`, `.mpeg`, `.mpg`, `.ogv`, and `.3gp`.
- The dashboard checks for an existing generated test with a matching video name and offers to open it. This is informational; you can still trigger the workflow again.

### Browse generated files

Generated files appear in the **Generated tests** panel when the VM file API is available. Use the search field to filter files, **Refresh** to reload immediately, or enable **Auto** to poll every 10 seconds. Auto-refresh is also enabled after a successful recording upload.

Select a file to open its code viewer. The viewer supports copying and downloading. For `.spec.ts` and `.spec.tsx` files, **Run Playwright** opens the test analysis and runner. A standalone file view is available at `/view?file=<encoded-filename>`.

### Run a Playwright spec

The runner is available for generated `.spec.ts` and `.spec.tsx` files. It loads the selected file as editable spec code and submits it to the configured Playwright webhook. Choose an HTTP or HTTPS target on an authorized hostname; URLs containing credentials or a port are rejected. The built-in authorized hosts are:

- `dt-app-v2-qa.oomnieye.com`
- `aiautomationpoc.vercel.app`

Additional hostnames can be configured with `NEXT_PUBLIC_PLAYWRIGHT_ALLOWED_TARGET_HOSTS`. Test execution is handled by the external workflow, not by a Playwright browser running inside this Next.js app. Saved results are checked every 10 seconds while the test analysis screen is visible.

## External services and API expectations

The dashboard relies on external integrations; this repository does not include the VM file server or n8n workflow implementations.

### VM file API

Set `NEXT_PUBLIC_VM_API_URL` to the VM server base URL. The dashboard expects:

- `GET /api/tests` to return either a list of file metadata objects or an object containing a `files` array. File entries include a `name`, `size`, and `createdAt`.
- `GET /api/tests/:filename` to return JSON with a string `content` field.
- `GET /api/tests/:filename/download` to return the file contents for download.

The browser sends the `ngrok-skip-browser-warning` header for the VM API. The Next.js download route at `/api/tests/:filename/download` proxies the VM download response for shared download links.

### Upload and Google Drive workflows

Local uploads send `multipart/form-data` to `NEXT_PUBLIC_UPLOAD_ENDPOINT`, with the configured binary field and metadata fields `filename`, `mimeType`, `size`, and `uploadedAt`. Configure the receiving endpoint to allow cross-origin requests from the dashboard origin (CORS).

Google Drive folder listing, file listing, and file triggering use fixed workflow webhooks in `components/VideoUploader.tsx`. The Drive trigger requires a file ID and name along with the target website URL, user name, and email. Configure and enable the corresponding external workflows for this feature.

### Playwright and video-count workflows

Playwright run requests and saved-result lookups use fixed webhook URLs in `lib/playwright-webhook.ts`. The daily and total video KPI sync uses a fixed webhook in `lib/activity.ts`. These integrations must be available and allow requests from the dashboard origin.

## Available scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the development server on port `3001`. |
| `npm run build` | Create a production build. |
| `npm run start` | Serve the production build on port `3001`. Run `npm run build` first. |
| `npm run typecheck` | Run TypeScript without emitting files. |

## Routes

| Route | Description |
| --- | --- |
| `/` | Main testing dashboard. Add `?file=<filename>` to select a generated file. |
| `/view?file=<filename>` | Standalone generated-file viewer. Add `&download=1` to download the file after it loads. |
| `/api/tests/:filename/download` | Next.js route that proxies a generated-file download from the VM API. |

## Project structure

```text
app/
  api/tests/[filename]/download/  VM-backed download proxy
  view/                           Standalone file viewer route
  globals.css                     Dashboard styles and theme variables
  layout.tsx                      Root layout and page metadata
  page.tsx                        Dashboard page
components/
  ActivityFeed.tsx                Filterable activity history
  CodeViewer.tsx                  Generated-file preview and actions
  ExecutionResultsView.tsx         Playwright results display
  FileLinkOptions.tsx             Share, open, and download actions
  PlaywrightRunnerPanel.tsx        Playwright runner form
  StandaloneFileViewer.tsx         Standalone file loading and view
  TestCategorySummaryModal.tsx     Test analysis, runner, and saved results
  TestFileExplorer.tsx             Generated-file list and refresh controls
  VideoUploader.tsx                Local and Google Drive recording workflows
lib/
  activity.ts                     Activity storage and video-count sync
  api.ts                           VM API client
  dashboard-links.ts               Shared view/download URL helpers
  generated-test-utils.ts         Test categorization and file matching
  playwright-webhook.ts           Playwright webhook client and validation
  types.ts                         Shared TypeScript types
.env.example                       Frontend and VM configuration examples
```

## Troubleshooting

- **VM file list is offline or empty:** verify `NEXT_PUBLIC_VM_API_URL`, ensure the VM server is running, and check that its `/api/tests` endpoint is reachable. If using ngrok, make sure the tunnel targets the file server.
- **Local upload is not configured:** set `NEXT_PUBLIC_UPLOAD_ENDPOINT` and restart the app.
- **Upload fails with a network/CORS error:** verify the workflow URL and allow the dashboard origin in the receiving workflow's CORS settings. Also check the endpoint's maximum request size.
- **Upload returns 404:** confirm the webhook URL and that its workflow is active. Test webhook URLs may require the workflow to be listening for a test event.
- **Google Drive content is unavailable:** verify the fixed Drive workflows are deployed, enabled, and returning the expected folder/file lists.
- **Playwright target is rejected:** use an allowed hostname over HTTP or HTTPS, without URL credentials or an explicit port. Add any additional hostname to `NEXT_PUBLIC_PLAYWRIGHT_ALLOWED_TARGET_HOSTS` and restart the app.
- **Playwright results are not shown:** check that the run and result workflows are reachable, allow the dashboard origin, and return the expected JSON response.

## Tech stack

- Next.js 16 App Router
- React 19
- TypeScript (strict mode)
- Tailwind CSS 4
