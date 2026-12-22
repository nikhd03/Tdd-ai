# TDD AI Testing Dashboard — Project Guide

Yeh document project ka overview, screen-by-screen workflow, visible controls, buttons, integrations, aur common issues explain karta hai. Is guide ko current source code ke behavior ke mutabiq rakha gaya hai.

> **Playwright entry point note:** Generated file list se file select karne par code viewer khulta hai. Current code viewer mein **Run Playwright** button nahi hai. Runner, test-analysis modal ke andar hai; yeh modal abhi uploader ke matching existing-test actions, jaise **View existing test** / **View test**, se khulta hai. Standalone viewer mein bhi runner button nahi hai.

## 1. Project kya karta hai?

Yeh Next.js web dashboard video recordings se automated tests banane aur unhein review/run karne ke workflow ka front end hai:

1. User local video upload karta hai ya Google Drive se video choose karke workflow trigger karta hai.
2. n8n/external workflow recording process karke generated test files VM file server par save karta hai.
3. Dashboard VM API se generated files ki list aur file content load karta hai.
4. User file view, copy, download, ya share kar sakta hai.
5. Existing-test review modal test cases ko categories mein summarize karta hai aur Playwright runner deta hai.
6. External Playwright workflow test execute karke result deta hai; saved result alag result webhook se poll hota hai.

Dashboard khud video-to-test generation ya browser-based Playwright execution nahi karta. Yeh external VM/n8n services ke saath UI aur API integration provide karta hai.

## 2. Dashboard screen

Main screen `/` route par hai. Iske major areas:

- **Header:** dashboard title, VM URL/configuration indicator, theme toggle.
- **KPI cards:** generated file count, video counts, current-page Playwright run counts, aur VM file-list pipeline status.
- **Upload test recording:** Google Drive aur local device ke workflows.
- **Generated tests:** VM par available test files, search, manual refresh, auto-refresh.
- **Activity:** current browser ki recent activity aur filters.
- **Code viewer modal:** generated file list se file select karne par.
- **Test category breakdown modal:** uploader ke existing-test review buttons se.

## 3. Header aur KPI cards

### VM status indicator

- VM API URL configured hai to header mein uska host dikhaya jata hai.
- URL configure nahi hai to `VM URL not configured` warning dikhti hai.
- Yeh URL configured hone ka indicator hai; actual VM availability **Pipeline status** file-list request ke result se pata chalti hai.

### Theme button

Sun/moon icon par click karke light aur dark theme toggle hoti hai. Theme current page session ke DOM par apply hoti hai; preference ko app local storage mein save nahi karta.

### KPI cards

- **Generated files:** VM se last successful file-list response mein mile total files.
- **Videos today:** video-count webhook/local browser cache se aaj ke triggers.
- **Total videos processed:** video-count webhook/local browser cache se all-time count.
- **Playwright runs:** current page session mein complete hue runs aur unke passed/failed test totals. Yeh run KPI refresh par browser storage se restore nahi hota.
- **Pipeline status:** generated-file API ki list request ke dauran `Syncing`, success par `Online`, failure par `Offline`; last successful sync ka relative time bhi dikh sakta hai.

## 4. Upload test recording panel

Google Drive folders page khulte hi external workflow se load hote hain. Isliye Google Drive list tabhi available hogi jab uska workflow response de.

### Google Drive controls

- **Google Drive folder** dropdown: folder select karne par us folder ki files workflow se load hoti hain.
- **Video file** dropdown: selected folder ke video files dikhata hai. Existing matching test ho to option ke saath `tests already generated` note aata hai.
- **Clear Drive selection:** selected video clear karta hai; selected folder rehta hai. Local file choose karne ke liye bhi Drive selection clear karein.
- **Website URL to test:** selected Drive video ke workflow ke liye site URL. Valid HTTP(S) URL dena hota hai; account credentials URL mein na daalein.
- **Your name** aur **Email address:** Drive workflow ke saath bheje jane wale user details. Email basic format validation se guzarta hai.
- **View existing test:** selected Drive video se matching generated test milne par review/analysis modal kholta hai. Isse existing test run karne ki koshish se pehle spec eligibility check karein.
- **View test:** selected folder ke video ke matching generated test ko review modal mein kholta hai.
- **Send to workflow:** selected Drive video, file ID/name, site URL, name aur email ko external workflow ko bhejta hai. Button tabhi enabled hota hai jab URL, name aur email valid hon.

Drive request chalne ke dauran indeterminate indicator dikhta hai. Request accept hone ke baad **Generating tests** progress bar workflow ke steps dikhata hai; Drive execution milne tak status queued reh sakta hai. UI mein Drive request ke liye **Cancel** button nahi hai; cancel control local upload ke liye hai. Workflow request successful hone ka matlab video trigger accept hua, generation complete hona nahi.

### Local video upload controls

- **Browse files / drop area:** click ya keyboard `Enter`/`Space` se file picker kholta hai. Ek video drag-and-drop bhi kar sakte hain.
- Accepted extension list: `.mp4`, `.mov`, `.webm`, `.mkv`, `.avi`, `.m4v`, `.mpeg`, `.mpg`, `.ogv`, `.3gp`; browser-detected `video/*` file types bhi accepted hain.
- Empty file aur configured size limit se badi file reject hoti hai. Default size limit `500 MB` hai.
- **Remove:** selected local file/status clear karta hai, taaki doosri file ya Drive source choose kar sakein.
- **View existing test:** selected local video se matching generated file milne par review/analysis modal kholta hai.
- **Upload video:** local video ko configured upload endpoint par multipart request mein bhejta hai.
- **Upload / trigger again:** existing matching test hone par bhi local video ko dobara bhejne deta hai; yeh duplicate-generation warning ko override karta hai.
- **Cancel:** chal raha local browser upload abort karta hai. Workflow ne request receive kar li ho to yeh us workflow ko rollback/stop nahi karta.
- **Upload another:** successful local upload ke baad selection/status reset karke naya upload start karta hai.
- Upload ke dauran progress percentage dikh sakta hai. Transfer 99% par pahunchne ke baad server response ka intezar hota hai.
- Upload accept hone ke baad transfer percentage alag rehta hai aur **Generating tests** workflow bar generation steps track karta hai. Agar response mein execution ID ya Drive file ID na mile to bar indeterminate “Processing in the workflow…” dikhata hai.
- Generation status success par generated-file list refresh hoti hai; error, timeout, ya progress API unavailable ho to uska status bar mein dikhaya jata hai.

Successful upload/Drive trigger par generated-file explorer ko refresh signal bheja jata hai aur auto-refresh on hota hai. Agar generated file turant na dikhe to explorer ka **Refresh** button use karein.

## 5. Generated tests panel

- **Filter files…** search box file name par case-insensitive filtering karta hai.
- **Auto (10s)** toggle har 10 second mein list refresh karta hai. Hidden browser tab mein background polling pause hoti hai; tab visible hone par refresh resume hota hai.
- **Refresh** button VM ke `GET /api/tests` endpoint se list dobara load karta hai. Request chalte waqt button disabled/spinning hota hai.
- File row/button par click karne se code viewer modal khulta hai.
- Nayi detect hui file ko **New** badge dikh sakta hai; file select karne par badge clear hota hai.
- Filename ke basis par detected category chips dikh sakte hain.
- Row mein file type badge, relative/absolute created time aur size dikhte hain.
- **Link Options** har file row ke saath separate actions kholta hai; details neeche dekhein.

Initial list empty ho to upload recording prompt dikhta hai. Search ke baad koi match na ho to “No matching files” state dikhti hai.

## 6. File viewer aur link actions

Generated file row select karne par viewer modal file content VM se load karta hai. Modal backdrop par click ya `Escape` se viewer band hota hai.

- **Copy Code:** loaded file ka poora raw code clipboard par copy karta hai. Success par button kuch der ke liye **Copied!** hota hai.
- **Download File:** generated file ko browser mein download karta hai.
- **Close (X):** viewer modal band karke file selection URL se hata deta hai.
- **Retry:** content load fail hone par file request dobara karta hai.
- **Download instead:** VM preview response file size/type ke kaaran reject kare (`413`/`415`) to direct download try karta hai.
- Empty file ho to code ke bajay empty-file message dikhaya jata hai.

### Link Options

**Link Options** summary ko expand/collapse karke share aur download controls dikhata hai:

- **Standalone View Link → Copy Link:** `/view?file=<filename>` URL clipboard par copy karta hai.
- **Standalone View Link → Open in new tab:** standalone viewer nayi tab mein kholta hai.
- **Download Link → Copy Link:** dashboard ke `/api/tests/:filename/download` proxy ka URL clipboard par copy karta hai.
- **Download Link → Download:** file ko turant download karta hai.
- Clipboard/download fail ho to component ke andar error message dikhta hai.

Standalone viewer URL par:

- `/view?file=<encoded-filename>` file ko dashboard chrome ke bina dikhata hai.
- `&download=1` content load hone ke baad us file ko automatically download karne ki koshish karta hai.
- URL mein file na ho, file na mile, ya VM request fail ho to state/error message dikhta hai.

## 7. Test category breakdown aur Playwright runner

### Modal kaise khulta hai?

Current code mein generated-file explorer row ya Code Viewer ke andar direct **Run Playwright** action wired nahi hai. Test analysis modal kholne ke liye uploader area mein matching existing test ke saamne **View existing test** / **View test** action use karein.

Modal generated file ko VM se dobara load karta hai. `Retry` button load fail hone par request dobara karta hai. Modal backdrop click, header **Close (X)** button, ya `Escape` se modal band hota hai.

### Category summary

Test declarations/scenarios ko detected category ke mutabiq count kiya jata hai:

- Functional
- Security
- Performance
- UI/UX
- Design
- Other / Uncategorized

Category ke cards total cases aur percentage dikhate hain. Agar koi test declaration/scenario detect nahi hua to “No test cases found” message dikhaya jata hai.

### Runner controls

- **Spec file name:** selected filename read-only hai.
- **Target URL:** test kis site par chalega. Default URL QA login page hai; valid authorized HTTP(S) host use karna zaroori hai.
- **Playwright spec code:** loaded code editable hai; run karne se pehle isse update kar sakte hain.
- **Run Playwright tests:** filename `.spec.ts` ya `.spec.tsx` ho, target allowed ho, aur code non-empty ho to external runner webhook ko request bhejta hai. Response mein execution ID ho to indeterminate progress bar dikhta hai aur inputs/button queued/running ke dauran disabled rehte hain. Progress success, error, timeout, ya unavailable hone par form dobara enable hota hai. Legacy workflow ka completed result response ab bhi seedha accept hota hai.

Default allowed hosts `dt-app-v2-qa.oomnieye.com` aur `aiautomationpoc.vercel.app` hain. `NEXT_PUBLIC_PLAYWRIGHT_ALLOWED_TARGET_HOSTS` se aur hostnames add kiye ja sakte hain. URL mein credentials ya non-default port allowed nahi hai. Browser validation ko execution security na samjhein; external runner ko bhi target URL aur submitted code validate karna chahiye.

### Execution results

- Modal khulte hi saved results webhook file ke liye check hota hai; visible rehne par har 10 seconds poll hota hai. Naye run ki progress success par isi polling flow se ek immediate result fetch bhi hota hai.
- Tab hidden ho to active poll abort/pause hota hai; visible hone par polling resume hoti hai.
- **Run passed / Run failed**, total/passed/failed/skipped counts, pass rate, target URL, duration, job ID aur category breakdown response mein available hone par dikhte hain.
- Failed test ke liye reason aur expected/received values dikh sakti hain; technical details expandable hoti hain.
- `Open Full Code` modal se bahar aakar selected file ka normal code viewer kholta hai.
- Runner ke completion par activity record aur current-page Playwright KPI update hota hai.

## 8. Activity panel

Activity browser `localStorage` mein store hoti hai; yeh central server-side audit log nahi hai. Maximum 100 events stored hote hain; panel ek waqt mein maximum 30 filtered events render karta hai.

- **All:** saare events.
- **Uploads:** upload/Drive trigger events.
- **Generated:** newly detected generated-file events.
- **Runs:** Playwright execution events.
- **Errors:** error category ya error status wale events.
- **Clear history:** current browser ki saved activity clear karta hai.

Events mein status, title, relative time, message aur source (`Local`, `Google Drive`, `VM Server`) dikh sakta hai.

## 9. Routes aur key integrations

| Route / service | Kaam |
| --- | --- |
| `/` | Main dashboard; `?file=<filename>` generated file ko select kar sakta hai. |
| `/view?file=<filename>` | Standalone generated-file viewer. |
| `/api/tests/:filename/download` | Next.js route VM file server se download response proxy karta hai. |
| VM `GET /api/tests` | Generated-file metadata list. |
| VM `GET /api/tests/:filename` | File content. |
| VM `GET /api/tests/:filename/download` | VM se direct file download. |
| Upload endpoint | Browser se multipart video upload. |
| Google Drive workflows | Folder list, folder ki file list, aur selected video trigger. |
| Playwright run/result workflows | Spec execution aur saved result polling. |
| Video-count workflow | Aaj ke aur total video counts sync. |

VM API URL `NEXT_PUBLIC_VM_API_URL` se aata hai. Local upload endpoint aur size/field settings `NEXT_PUBLIC_*` environment variables se aate hain. Google Drive, video-count, Playwright run aur result webhook URLs abhi code mein configured hain. CORS setup ke liye ensure karein ki external services production dashboard origin ko allow karti hain.

## 10. Repository ka map

```text
app/
  page.tsx                              Dashboard page/state
  layout.tsx                            Root layout aur metadata
  globals.css                           Theme aur UI styles
  view/page.tsx                         Standalone viewer route
  api/tests/[filename]/download/route.ts VM download proxy
components/
  VideoUploader.tsx                     Local/Google Drive recording controls
  TestFileExplorer.tsx                  Generated-file list/search/refresh
  CodeViewer.tsx                        File preview/copy/download
  FileLinkOptions.tsx                   Share/open/download actions
  TestCategorySummaryModal.tsx          Category summary/runner/results
  PlaywrightRunnerPanel.tsx              Spec execution form
  ExecutionResultsView.tsx               Run result display
  ActivityFeed.tsx                       Activity filters/history
  KpiBar.tsx                             Dashboard metrics
lib/
  api.ts                                 VM API client
  activity.ts                            Local activity and video counts
  dashboard-links.ts                     Shared URLs and clipboard helper
  generated-test-utils.ts                File matching and category analysis
  playwright-webhook.ts                  Playwright validation/API/result parsing
  format.ts                              Display formatting helpers
  types.ts                               Shared TypeScript types
```

## 11. Configuration, development, deployment

Key settings:

- `NEXT_PUBLIC_VM_API_URL`: VM API base URL.
- `NEXT_PUBLIC_UPLOAD_ENDPOINT`: local video upload endpoint.
- `NEXT_PUBLIC_UPLOAD_FIELD_NAME`: upload binary field; default `file`.
- `NEXT_PUBLIC_MAX_UPLOAD_MB`: browser-side upload size cap; default `500`.
- `NEXT_PUBLIC_PLAYWRIGHT_ALLOWED_TARGET_HOSTS`: additional allowed test hostnames.
- `TESTS_DIR`: separate VM server configuration, not read by this Next.js app.

Install and run locally:

```bash
npm ci
npm run dev
```

Development server default port `3001`. Other available commands:

```bash
npm run typecheck
npm run build
npm run start
```

`npm run start` also listens on port `3001`. `NEXT_PUBLIC_*` values are browser-visible and are included at build time; set them before a production build. Production mein deploy karte waqt Node.js-compatible Next.js host use karein; static-only export is project ke API download route ko support nahi karega. VM/n8n services ko alag se deploy karke dashboard origin ke liye CORS allow karein.

## 12. Known behavior and troubleshooting

- **File list offline:** confirm `NEXT_PUBLIC_VM_API_URL`, VM server availability, browser CORS, and ngrok settings.
- **Local upload not configured:** set `NEXT_PUBLIC_UPLOAD_ENDPOINT`.
- **Upload CORS/network error:** allow the exact dashboard origin in the upload workflow and ensure `OPTIONS`/CORS behavior is configured.
- **Google Drive list missing:** verify the folder/file workflows are live and return arrays in the expected shape.
- **No Playwright result:** verify run/result webhooks, target host configuration, CORS, and response format.
- **Runner isn't visible after clicking a generated file:** that is current UI behavior; file click opens the viewer. Use an existing-test review action in the uploader to open the analysis/runner modal.
- **Pipeline says Online:** this only confirms that generated-file listing succeeded; it does not guarantee every external n8n workflow is healthy.
- **KPI and activity differences:** activity is browser-local; Playwright run counters are page-session state; video counts are synchronized from the external workflow and cached locally.
