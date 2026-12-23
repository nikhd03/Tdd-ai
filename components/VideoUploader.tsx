"use client";

import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent, type KeyboardEvent } from "react";
import { formatBytes } from "@/lib/format";
import type { ActivityEvent, TestFileInfo, UploadStatus } from "@/lib/types";
import { recordVideoTrigger, syncVideosTriggeredToday } from "@/lib/activity";
import { findMatchingTestFile } from "@/lib/generated-test-utils";
import WorkflowProgressBar from "@/components/WorkflowProgressBar";
import {
  extractExecutionId,
  fetchProgressByExecution,
  fetchProgressByFile,
  GENERATION_STEPS,
  GENERATION_WORKFLOW_ID,
  type WorkflowProgress,
} from "@/lib/workflow-progress";

const UPLOAD_ENDPOINT = process.env.NEXT_PUBLIC_UPLOAD_ENDPOINT ?? "";
const FIELD_NAME = process.env.NEXT_PUBLIC_UPLOAD_FIELD_NAME || "file";
const MAX_UPLOAD_MB = Number(process.env.NEXT_PUBLIC_MAX_UPLOAD_MB || 500);
const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;
const ALLOWED_EXTENSIONS = [".mp4", ".mov", ".webm", ".mkv", ".avi", ".m4v", ".mpeg", ".mpg", ".ogv", ".3gp"];
const ACCEPT = ["video/*", ...ALLOWED_EXTENSIONS].join(",");
const FOLDER_WEBHOOK = "https://ai-automation-stage.oomnieye.com/webhook/get_folder_name";
const FILES_WEBHOOK = "https://ai-automation-stage.oomnieye.com/webhook/Get_file";
const FILE_FETCH_WEBHOOK = "https://ai-automation-stage.oomnieye.com/webhook/file_fetch";
const MAX_ACTIVE_VIDEOS = 2;
const PROGRESS_POLL_INTERVAL_MS = 3_000;
const MAX_PROGRESS_FAILURES = 3;
const MAX_PROGRESS_DURATION_MS = 15 * 60 * 1_000;

interface VideoUploaderProps {
  onUploaded?: (file: File | null, response: unknown) => void;
  onActivity?: (event: Omit<ActivityEvent, "id" | "timestamp">) => void;
  existingFiles: TestFileInfo[];
  onReviewGeneratedFile: (file: TestFileInfo) => void;
}

interface DriveItem {
  id: string;
  name: string;
  size?: number | string;
  type?: string;
  mimeType?: string;
}

type BatchVideoStatus = "queued" | "starting" | "running" | "success" | "error";

interface BatchVideo {
  id: string;
  fileName: string;
  source: "Local" | "Google Drive";
  driveFile: DriveItem | null;
  localFile: File | null;
  progress: WorkflowProgress | null;
  uploadPercent: number | null;
  status: BatchVideoStatus;
  error: string | null;
}

interface ExistingTestMatch {
  key: string;
  videoName: string;
  testFile: TestFileInfo;
}

interface ExistingTestsDropdownProps {
  title: string;
  description: string;
  matches: ExistingTestMatch[];
  onReviewGeneratedFile: (file: TestFileInfo) => void;
  onOpenChange: (open: boolean) => void;
}

function ExistingTestsDropdown({
  title,
  description,
  matches,
  onReviewGeneratedFile,
  onOpenChange,
}: ExistingTestsDropdownProps) {
  return (
    <details className="existing-tests-dropdown" onToggle={(event) => onOpenChange(event.currentTarget.open)}>
      <summary className="existing-tests-trigger">
        <span className="existing-tests-trigger-title">{title}</span>
        <span className="existing-tests-count">{matches.length} found</span>
        <span className="existing-tests-chevron" aria-hidden="true">⌄</span>
      </summary>
      <div className="notice notice-warning existing-test-notice existing-tests-popover">
        <p>{description}</p>
        <ul className="existing-test-list">
          {matches.map(({ key, videoName, testFile }) => (
            <li key={key}>
              <span><strong>{videoName}</strong> → {testFile.name}</span>
              <button type="button" className="button button-secondary" onClick={() => onReviewGeneratedFile(testFile)}>
                View test
              </button>
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}

function getExtension(name: string): string {
  const index = name.lastIndexOf(".");
  return index >= 0 ? name.slice(index).toLowerCase() : "";
}

function validateFile(file: File): string | null {
  const extension = getExtension(file.name);
  if (!file.type.startsWith("video/") && !ALLOWED_EXTENSIONS.includes(extension)) {
    return `"${file.name}" is not a supported video. Allowed: ${ALLOWED_EXTENSIONS.join(", ")}`;
  }
  if (file.size === 0) return `"${file.name}" is empty.`;
  if (file.size > MAX_UPLOAD_BYTES) return `"${file.name}" is ${formatBytes(file.size)}; the limit is ${MAX_UPLOAD_MB} MB.`;
  return null;
}

function isVideoDriveItem(file: DriveItem): boolean {
  return file.type?.startsWith("video/") === true
    || file.mimeType?.startsWith("video/") === true
    || ALLOWED_EXTENSIONS.includes(getExtension(file.name));
}

function isValidWorkflowUrl(value: string): boolean {
  try {
    const url = new URL(value.trim());
    return (url.protocol === "http:" || url.protocol === "https:")
      && Boolean(url.hostname)
      && !url.username
      && !url.password;
  } catch {
    return false;
  }
}

function messageFromResponse(xhr: XMLHttpRequest): { data: unknown; message: string | null } {
  const text = xhr.responseText ?? "";
  try {
    const data: unknown = text ? JSON.parse(text) : null;
    if (data && typeof data === "object") {
      const record = data as Record<string, unknown>;
      const message = record.message ?? record.error ?? record.status;
      return { data, message: typeof message === "string" ? message : null };
    }
    return { data, message: null };
  } catch {
    return { data: text, message: text && !text.trim().startsWith("<") ? text.slice(0, 200) : null };
  }
}

function extractDriveFileId(response: unknown): string | null {
  const values = Array.isArray(response) ? response : [response];
  for (const value of values) {
    if (!value || typeof value !== "object") continue;
    const record = value as Record<string, unknown>;
    const nested = record.data && typeof record.data === "object"
      ? record.data as Record<string, unknown>
      : null;
    for (const candidate of [record, nested]) {
      if (!candidate) continue;
      for (const key of ["id", "fileId", "driveFileId"]) {
        if (typeof candidate[key] === "string" && candidate[key].trim()) return candidate[key].trim();
      }
    }
  }
  return null;
}

function waitFor(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export default function VideoUploader({
  onUploaded,
  onActivity,
  existingFiles,
  onReviewGeneratedFile,
}: VideoUploaderProps) {
  const [localFiles, setLocalFiles] = useState<File[]>([]);
  const [status, setStatus] = useState<UploadStatus>("idle");
  const [message, setMessage] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [folders, setFolders] = useState<DriveItem[]>([]);
  const [driveFiles, setDriveFiles] = useState<DriveItem[]>([]);
  const [selectedFolder, setSelectedFolder] = useState<DriveItem | null>(null);
  const [selectedDriveFiles, setSelectedDriveFiles] = useState<DriveItem[]>([]);
  const [driveSearch, setDriveSearch] = useState("");
  const [workflowUrl, setWorkflowUrl] = useState("");
  const [workflowName, setWorkflowName] = useState("");
  const [workflowEmail, setWorkflowEmail] = useState("");
  const [folderLoading, setFolderLoading] = useState(true);
  const [fileLoading, setFileLoading] = useState(false);
  const [driveMessage, setDriveMessage] = useState<string | null>(null);
  const [batchVideos, setBatchVideos] = useState<BatchVideo[]>([]);
  const [hasSubmittedBatch, setHasSubmittedBatch] = useState(false);
  const [existingTestsOpen, setExistingTestsOpen] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const xhrRefs = useRef<Map<string, XMLHttpRequest>>(new Map());
  const requestControllers = useRef<Map<string, AbortController>>(new Map());
  const activeVideos = useRef<Set<string>>(new Set());
  const batchRef = useRef<BatchVideo[]>([]);
  const nextVideoId = useRef(0);
  const pumpQueueRef = useRef<() => void>(() => {});
  const dragDepth = useRef(0);
  const busy = batchVideos.some((video) => ["queued", "starting", "running"].includes(video.status));
  const localExistingTests: ExistingTestMatch[] = localFiles.flatMap((file) => {
    const testFile = findMatchingTestFile(file.name, existingFiles);
    return testFile ? [{ key: `${file.name}-${testFile.name}`, videoName: file.name, testFile }] : [];
  });
  const driveExistingTests: ExistingTestMatch[] = selectedDriveFiles.flatMap((file) => {
    const testFile = findMatchingTestFile(file.name, existingFiles);
    return testFile ? [{ key: `${file.id}-${testFile.name}`, videoName: file.name, testFile }] : [];
  });
  const folderExistingTests: ExistingTestMatch[] = selectedFolder && selectedDriveFiles.length === 0
    ? driveFiles.flatMap((driveFile) => {
        if (!isVideoDriveItem(driveFile)) return [];
        const testFile = findMatchingTestFile(driveFile.name, existingFiles);
        return testFile ? [{ key: `${driveFile.id}-${testFile.name}`, videoName: driveFile.name, testFile }] : [];
      })
    : [];
  const visibleDriveFiles = driveFiles
    .filter(isVideoDriveItem)
    .filter((file) => file.name.toLowerCase().includes(driveSearch.trim().toLowerCase()));
  const selectedDriveFileIds = new Set(selectedDriveFiles.map((file) => file.id));
  const allVisibleDriveFilesSelected = visibleDriveFiles.length > 0
    && visibleDriveFiles.every((file) => selectedDriveFileIds.has(file.id));
  const terminalCount = batchVideos.filter((video) => video.status === "success" || video.status === "error").length;
  const failedCount = batchVideos.filter((video) => video.status === "error").length;

  useEffect(() => {
    const controller = new AbortController();
    const loadFolders = async () => {
      setFolderLoading(true);
      try {
        const response = await fetch(FOLDER_WEBHOOK, {
          method: "POST",
          cache: "no-store",
          signal: controller.signal,
          headers: { Accept: "application/json", "Content-Type": "application/json" },
          body: JSON.stringify({}),
        });
        if (!response.ok) throw new Error(`Folders webhook returned HTTP ${response.status}`);
        const data: unknown = await response.json();
        if (!Array.isArray(data)) throw new Error("Folders webhook did not return a list.");
        setFolders(data.flatMap((item): DriveItem[] => {
          if (!item || typeof item !== "object") return [];
          const record = item as Record<string, unknown>;
          return typeof record.id === "string" && typeof record.name === "string"
            ? [{ id: record.id, name: record.name }]
            : [];
        }));
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setDriveMessage(error instanceof Error ? error.message : "Could not load Google Drive folders.");
      } finally {
        if (!controller.signal.aborted) setFolderLoading(false);
      }
    };
    void loadFolders();
    return () => controller.abort();
  }, []);

  useEffect(() => () => {
    xhrRefs.current.forEach((xhr) => xhr.abort());
    requestControllers.current.forEach((controller) => controller.abort());
  }, []);

  const updateBatchVideo = useCallback((id: string, patch: Partial<BatchVideo>) => {
    const next = batchRef.current.map((video) => video.id === id ? { ...video, ...patch } : video);
    batchRef.current = next;
    setBatchVideos(next);
  }, []);

  const processBatchVideo = useCallback(async (video: BatchVideo) => {
    const controller = new AbortController();
    requestControllers.current.set(video.id, controller);
    let responseData: unknown = null;
    try {
      recordVideoTrigger();
      void syncVideosTriggeredToday();
      onActivity?.({
        category: "upload",
        status: "started",
        source: video.source,
        title: video.source === "Google Drive" ? "Drive video triggered" : "Local video upload started",
        message: video.fileName,
        metadata: { fileName: video.fileName, ...(video.driveFile ? { fileId: video.driveFile.id } : {}) },
      });

      if (video.driveFile) {
        const response = await fetch(FILE_FETCH_WEBHOOK, {
          method: "POST",
          cache: "no-store",
          signal: controller.signal,
          headers: { Accept: "application/json", "Content-Type": "application/json" },
          body: JSON.stringify({
            id: video.driveFile.id,
            name: video.driveFile.name,
            url: workflowUrl.trim(),
            userName: workflowName.trim(),
            email: workflowEmail.trim(),
          }),
        });
        const text = await response.text();
        try {
          responseData = text ? JSON.parse(text) as unknown : null;
        } catch {
          responseData = text;
        }
        if (!response.ok) {
          const record = responseData && typeof responseData === "object"
            ? responseData as Record<string, unknown>
            : null;
          const errorMessage = record?.message ?? record?.error;
          throw new Error(typeof errorMessage === "string" ? errorMessage : `file_fetch returned HTTP ${response.status}.`);
        }
      } else if (video.localFile) {
        if (!UPLOAD_ENDPOINT) throw new Error("NEXT_PUBLIC_UPLOAD_ENDPOINT is not set. Add it to .env.local and restart the dev server.");
        updateBatchVideo(video.id, { uploadPercent: 0 });
        const form = new FormData();
        form.append(FIELD_NAME, video.localFile, video.localFile.name);
        form.append("filename", video.localFile.name);
        form.append("mimeType", video.localFile.type || "application/octet-stream");
        form.append("size", String(video.localFile.size));
        form.append("uploadedAt", new Date().toISOString());
        responseData = await new Promise<unknown>((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhrRefs.current.set(video.id, xhr);
          xhr.open("POST", UPLOAD_ENDPOINT, true);
          xhr.timeout = 0;
          if (UPLOAD_ENDPOINT.includes("ngrok")) xhr.setRequestHeader("ngrok-skip-browser-warning", "true");
          xhr.upload.onprogress = (event) => {
            if (event.lengthComputable) {
              updateBatchVideo(video.id, { uploadPercent: Math.min(99, Math.round((event.loaded / event.total) * 100)) });
            }
          };
          xhr.onload = () => {
            const parsed = messageFromResponse(xhr);
            if (xhr.status >= 200 && xhr.status < 300) {
              resolve(parsed.data);
              return;
            }
            const hint = xhr.status === 413 ? " The file may exceed the endpoint's size limit." : "";
            reject(new Error(`${parsed.message ?? `Upload failed with HTTP ${xhr.status}.`}${hint}`));
          };
          xhr.onerror = () => reject(new Error("Network error during upload. Check the endpoint and its CORS settings."));
          xhr.onabort = () => reject(new DOMException("Upload cancelled.", "AbortError"));
          xhr.send(form);
        });
      } else {
        throw new Error("This queued item no longer has a video to submit.");
      }

      const executionId = extractExecutionId(responseData);
      const progressFileId = executionId ? null : video.driveFile?.id ?? extractDriveFileId(responseData);
      if (!executionId && !progressFileId) {
        throw new Error("The workflow response did not include an execution ID for progress tracking.");
      }
      updateBatchVideo(video.id, {
        status: "running",
        uploadPercent: 100,
        progress: {
          executionId,
          status: "queued",
          percent: 0,
          lastDone: "",
          current: null,
          error: null,
        },
      });

      const startedAt = Date.now();
      let consecutiveFailures = 0;
      while (Date.now() - startedAt < MAX_PROGRESS_DURATION_MS) {
        let progress: WorkflowProgress;
        try {
          progress = executionId
            ? await fetchProgressByExecution(executionId, controller.signal)
            : await fetchProgressByFile(progressFileId as string, GENERATION_WORKFLOW_ID, controller.signal);
          consecutiveFailures = 0;
        } catch (error) {
          if (controller.signal.aborted) throw error;
          consecutiveFailures += 1;
          if (consecutiveFailures >= MAX_PROGRESS_FAILURES) {
            throw error instanceof Error ? error : new Error("Could not load workflow progress.");
          }
          await waitFor(PROGRESS_POLL_INTERVAL_MS, controller.signal);
          continue;
        }

        updateBatchVideo(video.id, { status: "running", progress });
        if (progress.status === "success") {
          updateBatchVideo(video.id, { status: "success", progress, error: null });
          onActivity?.({
            category: "generated",
            status: "success",
            source: video.source,
            title: "Test generation completed",
            message: video.fileName,
            metadata: { fileName: video.fileName },
          });
          onUploaded?.(video.localFile, responseData);
          return;
        }
        if (progress.status === "error") throw new Error(progress.error || `Generation failed for ${video.fileName}.`);
        await waitFor(PROGRESS_POLL_INTERVAL_MS, controller.signal);
      }
      throw new Error("Progress tracking timed out after 15 minutes.");
    } catch (error) {
      if (controller.signal.aborted) return;
      const errorMessage = error instanceof Error ? error.message : `Could not process ${video.fileName}.`;
      updateBatchVideo(video.id, { status: "error", error: errorMessage });
      onActivity?.({
        category: "error",
        status: "error",
        source: video.source,
        title: "Test generation failed",
        message: `${video.fileName}: ${errorMessage}`,
        metadata: { fileName: video.fileName },
      });
      onUploaded?.(video.localFile, responseData);
    } finally {
      requestControllers.current.delete(video.id);
      xhrRefs.current.delete(video.id);
    }
  }, [onActivity, onUploaded, updateBatchVideo, workflowEmail, workflowName, workflowUrl]);

  const pumpQueue = useCallback(() => {
    while (activeVideos.current.size < MAX_ACTIVE_VIDEOS) {
      const queuedVideo = batchRef.current.find(
        (video) => video.status === "queued" && !activeVideos.current.has(video.id),
      );
      if (!queuedVideo) break;
      activeVideos.current.add(queuedVideo.id);
      updateBatchVideo(queuedVideo.id, { status: "starting", error: null });
      void processBatchVideo(queuedVideo).finally(() => {
        activeVideos.current.delete(queuedVideo.id);
        const hasQueued = batchRef.current.some((video) => video.status === "queued");
        if (!hasQueued && activeVideos.current.size === 0) {
          setStatus(batchRef.current.some((item) => item.status === "error") ? "error" : "success");
        }
        pumpQueueRef.current();
      });
    }
  }, [processBatchVideo, updateBatchVideo]);
  pumpQueueRef.current = pumpQueue;

  const submitBatch = (videos: BatchVideo[]) => {
    if (!videos.length) return;
    batchRef.current = videos;
    setBatchVideos(videos);
    setHasSubmittedBatch(true);
    setStatus("uploading");
    setMessage(null);
    pumpQueueRef.current();
  };

  const retryBatchVideo = (id: string) => {
    const video = batchRef.current.find((item) => item.id === id);
    if (!video || video.status !== "error") return;
    updateBatchVideo(id, { status: "queued", progress: null, uploadPercent: null, error: null });
    setStatus("uploading");
    pumpQueueRef.current();
  };

  const selectFolder = async (folderId: string) => {
    setExistingTestsOpen(false);
    const folder = folders.find((item) => item.id === folderId) ?? null;
    setSelectedFolder(folder);
    setSelectedDriveFiles([]);
    setDriveFiles([]);
    setDriveSearch("");
    setDriveMessage(null);
    if (!folder) return;
    setFileLoading(true);
    try {
      const response = await fetch(FILES_WEBHOOK, {
        method: "POST",
        cache: "no-store",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ id: folder.id, name: folder.name }),
      });
      if (!response.ok) throw new Error(`Files webhook returned HTTP ${response.status}`);
      const data: unknown = await response.json();
      if (!Array.isArray(data)) throw new Error("Files webhook did not return a list.");
      setDriveFiles(data.flatMap((item): DriveItem[] => {
        if (!item || typeof item !== "object") return [];
        const record = item as Record<string, unknown>;
        if (typeof record.id !== "string" || typeof record.name !== "string") return [];
        return [{
          id: record.id,
          name: record.name,
          size: typeof record.size === "number" || typeof record.size === "string" ? record.size : undefined,
          type: typeof record.type === "string" ? record.type : undefined,
          mimeType: typeof record.mimeType === "string"
            ? record.mimeType
            : typeof record.mime_type === "string"
              ? record.mime_type
              : undefined,
        }];
      }));
    } catch (error) {
      setDriveFiles([]);
      setDriveMessage(error instanceof Error ? error.message : "Could not load files from this folder.");
    } finally {
      setFileLoading(false);
    }
  };

  const toggleDriveFile = (file: DriveItem) => {
    setExistingTestsOpen(false);
    setSelectedDriveFiles((current) => current.some((selected) => selected.id === file.id)
      ? current.filter((selected) => selected.id !== file.id)
      : [...current, file]);
    setLocalFiles([]);
    setDriveMessage(null);
  };

  const toggleVisibleDriveFiles = () => {
    const visibleIds = new Set(visibleDriveFiles.map((file) => file.id));
    setSelectedDriveFiles((current) => allVisibleDriveFilesSelected
      ? current.filter((file) => !visibleIds.has(file.id))
      : [
          ...current,
          ...visibleDriveFiles.filter((file) => !current.some((selected) => selected.id === file.id)),
        ]);
  };

  const addLocalFiles = (selected: FileList | File[]) => {
    if (busy || selectedDriveFiles.length > 0) return;
    setExistingTestsOpen(false);
    const incoming = Array.from(selected);
    const invalid = incoming.map(validateFile).find(Boolean);
    if (invalid) {
      setStatus("error");
      setMessage(invalid);
      return;
    }
    setLocalFiles((current) => {
      const seen = new Set(current.map((file) => `${file.name}:${file.size}:${file.lastModified}`));
      const additions = incoming.filter((file) => {
        const key = `${file.name}:${file.size}:${file.lastModified}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      return [...current, ...additions];
    });
    setSelectedDriveFiles([]);
    setSelectedFolder(null);
    setDriveFiles([]);
    setStatus("idle");
    setMessage(null);
  };

  const removeLocalFile = (fileToRemove: File) => {
    setExistingTestsOpen(false);
    setLocalFiles((current) => current.filter((file) => file !== fileToRemove));
  };

  const removeDriveFile = (fileId: string) => {
    setExistingTestsOpen(false);
    setSelectedDriveFiles((current) => current.filter((file) => file.id !== fileId));
  };

  const onInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    if (event.target.files) addLocalFiles(event.target.files);
    event.target.value = "";
  };

  const onDragEnter = (event: DragEvent) => {
    event.preventDefault();
    dragDepth.current += 1;
    setIsDragging(true);
  };
  const onDragLeave = (event: DragEvent) => {
    event.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setIsDragging(false);
  };
  const onDragOver = (event: DragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  };
  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    dragDepth.current = 0;
    setIsDragging(false);
    if (busy || selectedDriveFiles.length > 0) return;
    addLocalFiles(event.dataTransfer.files);
  };

  const openPicker = () => {
    if (!busy && selectedDriveFiles.length === 0) inputRef.current?.click();
  };
  const onZoneKey = (event: KeyboardEvent) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openPicker();
    }
  };

  const removeAllSelections = () => {
    setExistingTestsOpen(false);
    setLocalFiles([]);
    setSelectedDriveFiles([]);
    setStatus("idle");
    setMessage(null);
    setDriveMessage(null);
  };

  const upload = () => {
    if (selectedDriveFiles.length) {
      if (!isValidWorkflowUrl(workflowUrl) || !workflowName.trim() || !workflowEmail.trim()) {
        setDriveMessage("Enter a valid website URL, your name, and an email address.");
        return;
      }
      submitBatch(selectedDriveFiles.map((driveFile) => ({
        id: `video-${++nextVideoId.current}`,
        fileName: driveFile.name,
        source: "Google Drive",
        driveFile,
        localFile: null,
        progress: null,
        uploadPercent: null,
        status: "queued",
        error: null,
      })));
      return;
    }
    if (localFiles.length) {
      submitBatch(localFiles.map((localFile) => ({
        id: `video-${++nextVideoId.current}`,
        fileName: localFile.name,
        source: "Local",
        driveFile: null,
        localFile,
        progress: null,
        uploadPercent: null,
        status: "queued",
        error: null,
      })));
    }
  };

  const selectedVideosCount = selectedDriveFiles.length || localFiles.length;
  const canSubmit = selectedDriveFiles.length
    ? isValidWorkflowUrl(workflowUrl) && Boolean(workflowName.trim()) && Boolean(workflowEmail.trim())
    : localFiles.length > 0;

  return (
    <section className={`panel upload-panel${existingTestsOpen ? " has-existing-tests-open" : ""}`}>
      <header className="panel-header upload-panel-header">
        <div className="upload-header-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 15V3m-4 4 4-4 4 4" />
            <path d="M5 14v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4" />
          </svg>
        </div>
        <div className="panel-header-copy">
          <h2 className="card-title">Upload test recordings</h2>
          <p className="panel-meta">Choose multiple Google Drive videos or upload videos from your device.</p>
        </div>
        {!UPLOAD_ENDPOINT && <span className="config-chip">Device upload not configured</span>}
      </header>

      <div className="panel-body upload-panel-body">
        <section className="upload-source-section" aria-labelledby="drive-source-title">
          <div className="upload-section-heading">
            <span className="upload-step-number" aria-hidden="true">01</span>
            <div>
              <h3 id="drive-source-title">Choose from Google Drive</h3>
              <p>Select a folder, then choose one or more videos.</p>
            </div>
          </div>

          <div className="drive-select-grid">
            <div className="field-block">
              <label className="field-label" htmlFor="drive-folder">Google Drive folder</label>
              <select
                id="drive-folder"
                className="input select-input"
                value={selectedFolder?.id ?? ""}
                onChange={(event) => void selectFolder(event.target.value)}
                disabled={folderLoading || busy || localFiles.length > 0}
              >
                <option value="">{folderLoading ? "Loading folders..." : folders.length ? "Select a folder" : "No folders available"}</option>
                {folders.map((folder) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
              </select>
            </div>
            <div className="field-block drive-video-field">
              <label className="field-label" htmlFor="drive-search">Find videos</label>
              <input
                id="drive-search"
                className="input"
                type="search"
                value={driveSearch}
                onChange={(event) => setDriveSearch(event.target.value)}
                placeholder="Search videos by name"
                disabled={!selectedFolder || fileLoading || busy || localFiles.length > 0}
                aria-describedby="drive-picker-help"
              />
              <p id="drive-picker-help" className="helper-text">
                {fileLoading ? "Loading videos…" : "Check each video to add it to your selection."}
              </p>
              {selectedFolder && !fileLoading && (
                <div className="drive-picker-toolbar">
                  <span aria-live="polite">
                    {selectedDriveFiles.length} selected · {visibleDriveFiles.length} shown
                  </span>
                  <button
                    type="button"
                    className="text-button"
                    onClick={toggleVisibleDriveFiles}
                    disabled={busy || visibleDriveFiles.length === 0}
                    aria-pressed={allVisibleDriveFilesSelected}
                  >
                    {allVisibleDriveFilesSelected ? "Deselect shown" : "Select shown"}
                  </button>
                </div>
              )}
              {selectedDriveFiles.length > 0 && (
                <div className="batch-selection-list drive-selected-list" aria-label="Selected Google Drive videos" role="list">
                  <strong className="drive-selected-heading">Selected videos ({selectedDriveFiles.length})</strong>
                  {selectedDriveFiles.map((driveFile) => (
                    <div className="batch-selection-item" key={driveFile.id} role="listitem">
                      <span className="batch-selection-name" title={driveFile.name}>{driveFile.name}</span>
                      {driveFile.size && (
                        <span className="selection-meta">
                          {typeof driveFile.size === "number" ? formatBytes(driveFile.size) : driveFile.size}
                        </span>
                      )}
                      <button type="button" className="batch-remove-button" onClick={() => removeDriveFile(driveFile.id)} aria-label={`Remove ${driveFile.name}`} disabled={busy}>×</button>
                    </div>
                  ))}
                </div>
              )}
              <div className="drive-video-picker" role="group" aria-label="Google Drive videos">
                {!selectedFolder ? (
                  <p className="drive-picker-empty">Select a folder to browse its videos.</p>
                ) : fileLoading ? (
                  <p className="drive-picker-empty" role="status">Loading videos…</p>
                ) : visibleDriveFiles.length === 0 ? (
                  <p className="drive-picker-empty">
                    {driveFiles.some(isVideoDriveItem) ? "No videos match your search." : "No video files found in this folder."}
                  </p>
                ) : visibleDriveFiles.map((driveFile) => (
                  <label className="drive-video-option" key={driveFile.id}>
                    <input
                      type="checkbox"
                      checked={selectedDriveFileIds.has(driveFile.id)}
                      onChange={() => toggleDriveFile(driveFile)}
                      disabled={busy || localFiles.length > 0}
                    />
                    <span className="drive-video-option-name" title={driveFile.name}>{driveFile.name}</span>
                    <span className="drive-video-option-meta">
                      {typeof driveFile.size === "number" ? formatBytes(driveFile.size) : driveFile.size ?? ""}
                    </span>
                  </label>
                ))}
              </div>
            </div>
          </div>

          {selectedDriveFiles.length > 0 && (
            <>
              <div className="field-block workflow-url-field">
                <label className="field-label" htmlFor="workflow-url">Website URL to test</label>
                <input
                  id="workflow-url"
                  className="input"
                  type="url"
                  value={workflowUrl}
                  onChange={(event) => { setWorkflowUrl(event.target.value); setDriveMessage(null); }}
                  placeholder="https://example.com"
                  autoComplete="url"
                  disabled={busy}
                />
                <p className="helper-text">Enter the site URL for the workflow. Do not include account credentials.</p>
              </div>
              <div className="drive-select-grid">
                
                <div className="field-block">
                  <label className="field-label" htmlFor="workflow-email">Email address</label>
                  <input id="workflow-email" className="input" type="email" value={workflowEmail} onChange={(event) => setWorkflowEmail(event.target.value)} placeholder="you@example.com" autoComplete="email" disabled={busy} />
                </div>
                <div className="field-block">
                  <label className="field-label" htmlFor="workflow-name">Password</label>
                  <input id="workflow-name" className="input" type="password" value={workflowName} onChange={(event) => setWorkflowName(event.target.value)} placeholder="Your password" autoComplete="current-password" disabled={busy} />
                </div>
              </div>
            </>
          )}
          {driveMessage && <p role="status" className="notice notice-neutral drive-notice">{driveMessage}</p>}
          {driveExistingTests.length > 0 && (
            <ExistingTestsDropdown
              title="Some selected videos already have generated tests."
              description="You can still trigger these videos again."
              matches={driveExistingTests}
              onReviewGeneratedFile={onReviewGeneratedFile}
              onOpenChange={setExistingTestsOpen}
            />
          )}
          {folderExistingTests.length > 0 && (
            <ExistingTestsDropdown
              title="Existing tests found in this folder."
              description="These videos already have generated tests."
              matches={folderExistingTests}
              onReviewGeneratedFile={onReviewGeneratedFile}
              onOpenChange={setExistingTestsOpen}
            />
          )}
        </section>

        <div className="upload-source-divider" aria-hidden="true"><span>OR</span></div>

        <section className="upload-source-section local-upload-section" aria-labelledby="local-source-title">
          <div className="upload-section-heading">
            <span className="upload-step-number" aria-hidden="true">02</span>
            <div>
              <h3 id="local-source-title">Upload from your device</h3>
              <p>Choose multiple videos or drag them into the area below.</p>
            </div>
          </div>
          <div
            role="button"
            tabIndex={0}
            aria-disabled={busy || selectedDriveFiles.length > 0}
            aria-label="Choose or drop video files"
            onClick={openPicker}
            onKeyDown={onZoneKey}
            onDragEnter={onDragEnter}
            onDragLeave={onDragLeave}
            onDragOver={onDragOver}
            onDrop={onDrop}
            className={`dropzone${isDragging ? " is-dragging" : ""}`}
          >
            <svg aria-hidden className="dropzone-icon" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 10.5l4.72-4.72a.75.75 0 011.28.53v11.38a.75.75 0 01-1.28.53l-4.72-4.72M4.5 18.75h9a2.25 2.25 0 002.25-2.25v-9a2.25 2.25 0 00-2.25-2.25h-9A2.25 2.25 0 002.25 7.5v9a2.25 2.25 0 002.25 2.25z" />
            </svg>
            <p className="dropzone-prompt"><strong>Browse files</strong> or drag and drop videos</p>
            <p className="helper-text">MP4, MOV, WEBM, MKV, AVI · up to {MAX_UPLOAD_MB} MB each</p>
            <input ref={inputRef} type="file" accept={ACCEPT} multiple className="hidden" onChange={onInputChange} disabled={busy || selectedDriveFiles.length > 0} />
          </div>
          {localFiles.length > 0 && (
            <div className="batch-selection-list" aria-label="Selected local videos">
              {localFiles.map((file) => (
                <div className="batch-selection-item" key={`${file.name}:${file.size}:${file.lastModified}`}>
                  <span className="batch-selection-name" title={file.name}>{file.name}</span>
                  <span className="selection-meta">{formatBytes(file.size)}</span>
                  <button type="button" className="batch-remove-button" onClick={() => removeLocalFile(file)} aria-label={`Remove ${file.name}`} disabled={busy}>×</button>
                </div>
              ))}
            </div>
          )}
          {localExistingTests.length > 0 && (
            <ExistingTestsDropdown
              title="Some selected videos already have generated tests."
              description="You can still upload these videos again."
              matches={localExistingTests}
              onReviewGeneratedFile={onReviewGeneratedFile}
              onOpenChange={setExistingTestsOpen}
            />
          )}
          {message && <p role={status === "error" ? "alert" : "status"} className={`notice ${status === "error" ? "notice-error" : "notice-neutral"}`}>{message}</p>}
        </section>

        {selectedVideosCount > 0 && (
          <div className="upload-actions upload-actions-primary">
            <span className="batch-selected-count">{selectedVideosCount} video{selectedVideosCount === 1 ? "" : "s"} selected</span>
            <button type="button" onClick={removeAllSelections} className="button button-secondary" disabled={busy}>Clear selection</button>
            <button type="button" onClick={upload} disabled={!canSubmit || busy} className="button button-primary">
              {selectedDriveFiles.length ? "Send to workflow" : `Upload ${localFiles.length} video${localFiles.length === 1 ? "" : "s"}`}
            </button>
          </div>
        )}

        {hasSubmittedBatch && batchVideos.length > 0 && (
          <section className="batch-progress-section" aria-labelledby="batch-progress-heading">
            <header className="batch-progress-header">
              <h3 id="batch-progress-heading">Generation progress</h3>
              <p role="status" aria-live="polite">
                {terminalCount} of {batchVideos.length} completed{failedCount ? `, ${failedCount} failed` : ""}
              </p>
            </header>
            <div className="batch-progress-list">
              {batchVideos.map((video) => (
                <article className="batch-progress-item" key={video.id}>
                  <div className="batch-progress-item-heading">
                    <strong className="batch-selection-name" title={video.fileName}>{video.fileName}</strong>
                    <span className={`batch-status batch-status-${video.status}`}>
                      {video.status === "starting" ? "Starting" : video.status === "running" ? "Running" : video.status === "success" ? "Completed" : video.status === "error" ? "Failed" : "Queued"}
                    </span>
                  </div>
                  {video.progress || video.status === "queued" || video.status === "starting" ? (
                    <WorkflowProgressBar progress={video.progress} steps={GENERATION_STEPS} title="Generating tests" />
                  ) : null}
                  {video.uploadPercent !== null && !video.progress && (
                    <div className="batch-upload-progress">
                      <span>Uploading video… {video.uploadPercent}%</span>
                      <div className="progress-track" role="progressbar" aria-valuenow={video.uploadPercent} aria-valuemin={0} aria-valuemax={100}>
                        <div className="progress-value" style={{ width: `${video.uploadPercent}%` }} />
                      </div>
                    </div>
                  )}
                  {video.error && <p className="notice notice-error batch-error" role="alert">{video.error}</p>}
                  {video.status === "error" && (
                    <button type="button" className="button button-secondary batch-retry-button" onClick={() => retryBatchVideo(video.id)}>Retry this video</button>
                  )}
                </article>
              ))}
            </div>
          </section>
        )}
      </div>
    </section>
  );
}
