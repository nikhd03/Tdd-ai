"use client";

import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent, type KeyboardEvent } from "react";
import { formatBytes } from "@/lib/format";
import type { ActivityEvent, TestFileInfo, UploadStatus } from "@/lib/types";
import { recordVideoTrigger, syncVideosTriggeredToday } from "@/lib/activity";
import { findMatchingTestFile } from "@/lib/generated-test-utils";
import { useWorkflowProgress } from "@/hooks/useWorkflowProgress";
import WorkflowProgressBar from "@/components/WorkflowProgressBar";
import {
  extractExecutionId,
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

interface VideoUploaderProps {
  /** Called after the endpoint accepts the upload. */
  onUploaded?: (file: File | null, response: unknown) => void;
  /** Emits structured pipeline activity for the dashboard feed. */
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

interface GenerationTracking {
  key: number;
  executionId: string | null;
  driveFileId: string | null;
  fileName: string;
  source: "Local" | "Google Drive";
  uploadedFile: File | null;
  response: unknown;
}

const UNTRACKED_GENERATION_PROGRESS: WorkflowProgress = {
  executionId: null,
  status: "running",
  percent: 0,
  lastDone: "",
  current: "Processing in the workflow",
  error: null,
};

function getExtension(name: string): string {
  const i = name.lastIndexOf(".");
  return i >= 0 ? name.slice(i).toLowerCase() : "";
}

function extractDriveFileId(response: unknown): string | null {
  const record = (value: unknown): Record<string, unknown> | null => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
    return value as Record<string, unknown>;
  };
  const root = Array.isArray(response)
    ? record(response.find((item) => record(item) !== null))
    : record(response);
  const data = record(root?.data);
  for (const candidate of [root, data]) {
    if (!candidate) continue;
    for (const key of ["id", "fileId", "driveFileId"]) {
      if (typeof candidate[key] === "string" && candidate[key].trim()) {
        return candidate[key].trim();
      }
    }
  }
  return null;
}

function validateFile(file: File): string | null {
  const ext = getExtension(file.name);
  const isVideo = file.type.startsWith("video/") || ALLOWED_EXTENSIONS.includes(ext);
  if (!isVideo) return `"${file.name}" is not a supported video. Allowed: ${ALLOWED_EXTENSIONS.join(", ")}`;
  if (file.size === 0) return `"${file.name}" is empty.`;
  if (file.size > MAX_UPLOAD_BYTES) {
    return `"${file.name}" is ${formatBytes(file.size)}; the limit is ${MAX_UPLOAD_MB} MB.`;
  }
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
      const d = data as Record<string, unknown>;
      const msg = d.message ?? d.error ?? d.status;
      return { data, message: typeof msg === "string" ? msg : null };
    }
    return { data, message: null };
  } catch {
    return { data: text, message: text && !text.trim().startsWith("<") ? text.slice(0, 200) : null };
  }
}

export default function VideoUploader({
  onUploaded,
  onActivity,
  existingFiles,
  onReviewGeneratedFile,
}: VideoUploaderProps) {
  const [file, setFile] = useState<File | null>(null);
  const [status, setStatus] = useState<UploadStatus>("idle");
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [folders, setFolders] = useState<DriveItem[]>([]);
  const [files, setFiles] = useState<DriveItem[]>([]);
  const [selectedFolder, setSelectedFolder] = useState<DriveItem | null>(null);
  const [selectedDriveFile, setSelectedDriveFile] = useState<DriveItem | null>(null);
  const [workflowUrl, setWorkflowUrl] = useState("");
  const [workflowName, setWorkflowName] = useState("");
  const [workflowEmail, setWorkflowEmail] = useState("");
  const [folderLoading, setFolderLoading] = useState(true);
  const [fileLoading, setFileLoading] = useState(false);
  const [driveMessage, setDriveMessage] = useState<string | null>(null);
  const [generationTracking, setGenerationTracking] = useState<GenerationTracking | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const xhrRef = useRef<XMLHttpRequest | null>(null);
  const dragDepth = useRef(0);
  const generationKey = useRef(0);
  const completedGenerationKey = useRef<number | null>(null);
  const generationProgress = useWorkflowProgress({
    executionId: generationTracking?.executionId,
    driveFileId: generationTracking?.driveFileId,
    workflowId: GENERATION_WORKFLOW_ID,
    enabled: Boolean(generationTracking?.executionId || generationTracking?.driveFileId),
    maxDurationMs: 30 * 60 * 1000,
  });
  const uploading = status === "uploading";
  const localSelectionDisabled = uploading || Boolean(selectedDriveFile);
  const driveSelectionDisabled = uploading || Boolean(file);
  const localExistingTest = file ? findMatchingTestFile(file.name, existingFiles) : null;
  const selectedDriveExistingTest = selectedDriveFile
    ? findMatchingTestFile(selectedDriveFile.name, existingFiles)
    : null;
  const folderExistingTests = selectedFolder && !selectedDriveFile
    ? (() => {
        const seen = new Set<string>();
        return files.flatMap((driveFile) => {
          if (!isVideoDriveItem(driveFile)) return [];
          const testFile = findMatchingTestFile(driveFile.name, existingFiles);
          if (!testFile) return [];
          const key = `${driveFile.name}\u0000${testFile.name}`;
          if (seen.has(key)) return [];
          seen.add(key);
          return [{ key, videoName: driveFile.name, testFile }];
        });
      })()
    : [];

  useEffect(() => () => xhrRef.current?.abort(), []);

  const resetGenerationProgress = () => {
    generationProgress.reset();
    setGenerationTracking(null);
  };

  const startGenerationProgress = (tracking: Omit<GenerationTracking, "key">) => {
    generationProgress.reset();
    completedGenerationKey.current = null;
    generationKey.current += 1;
    setGenerationTracking({ ...tracking, key: generationKey.current });
  };

  useEffect(() => {
    if (!generationTracking || !generationProgress.progress) return;
    const { status, error } = generationProgress.progress;
    if (status !== "success" && status !== "error") return;
    if (completedGenerationKey.current === generationTracking.key) return;

    completedGenerationKey.current = generationTracking.key;
    if (status === "success") {
      onUploaded?.(generationTracking.uploadedFile, generationTracking.response);
      onActivity?.({
        category: "generated",
        status: "success",
        source: generationTracking.source,
        title: "Test generation completed",
        message: generationTracking.fileName,
        metadata: { fileName: generationTracking.fileName },
      });
    } else {
      onActivity?.({
        category: "error",
        status: "error",
        source: generationTracking.source,
        title: "Test generation failed",
        message: error || `Generation failed for ${generationTracking.fileName}.`,
        metadata: { fileName: generationTracking.fileName },
      });
    }
  }, [generationProgress.progress, generationTracking, onActivity, onUploaded]);

  useEffect(() => {
    const controller = new AbortController();

    const loadFolders = async () => {
      setFolderLoading(true);
      setDriveMessage(null);
      try {
        const response = await fetch(FOLDER_WEBHOOK, {
          method: "POST",
          cache: "no-store",
          signal: controller.signal,
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({}),
        });
        if (!response.ok) throw new Error(`Folders webhook returned HTTP ${response.status}`);
        const data: unknown = await response.json();
        if (!Array.isArray(data)) throw new Error("Folders webhook did not return a list.");
        setFolders(
          data.filter(
            (item): item is DriveItem =>
              typeof item === "object" &&
              item !== null &&
              typeof (item as Record<string, unknown>).id === "string" &&
              typeof (item as Record<string, unknown>).name === "string",
          ),
        );
        onActivity?.({
          category: "folder",
          status: "success",
          source: "Google Drive",
          title: "Google Drive folders loaded",
          message: `${data.length} folder${data.length === 1 ? "" : "s"} available`,
        });
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setFolders([]);
        setDriveMessage(error instanceof Error ? error.message : "Could not load Google Drive folders.");
        onActivity?.({
          category: "error",
          status: "error",
          source: "Google Drive",
          title: "Could not load Google Drive folders",
          message: error instanceof Error ? error.message : undefined,
        });
      } finally {
        if (!controller.signal.aborted) setFolderLoading(false);
      }
    };

    void loadFolders();
    return () => controller.abort();
  }, []);

  const selectFolder = async (folderId: string) => {
    if (driveSelectionDisabled) return;
    const folder = folders.find((item) => item.id === folderId) ?? null;
    if (selectedDriveFile) resetGenerationProgress();
    setSelectedFolder(folder);
    setSelectedDriveFile(null);
    setFiles([]);
    setDriveMessage(null);
    if (!folder) return;
    onActivity?.({
      category: "folder",
      status: "success",
      source: "Google Drive",
      title: `Folder selected: ${folder.name}`,
      message: folder.id,
      metadata: { folderId: folder.id, folderName: folder.name },
    });

    setFileLoading(true);
    try {
      const response = await fetch(FILES_WEBHOOK, {
        method: "POST",
        cache: "no-store",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ id: folder.id, name: folder.name }),
      });
      if (!response.ok) throw new Error(`Files webhook returned HTTP ${response.status}`);
      const data: unknown = await response.json();
      if (!Array.isArray(data)) throw new Error("Files webhook did not return a list.");
      setFiles(
        data.flatMap((item): DriveItem[] => {
          if (!item || typeof item !== "object") return [];
          const record = item as Record<string, unknown>;
          if (typeof record.id !== "string" || typeof record.name !== "string") return [];
          return [{
            id: record.id,
            name: record.name,
            size: typeof record.size === "number" || typeof record.size === "string" ? record.size : undefined,
            type: typeof record.type === "string" ? record.type : undefined,
            mimeType:
              typeof record.mimeType === "string"
                ? record.mimeType
                : typeof record.mime_type === "string"
                  ? record.mime_type
                  : undefined,
          }];
        }),
      );
    } catch (error) {
      setFiles([]);
      setDriveMessage(error instanceof Error ? error.message : "Could not load files from this folder.");
    } finally {
      setFileLoading(false);
    }
  };

  const selectDriveFile = (fileId: string) => {
    if (driveSelectionDisabled) return;
    const driveFile = files.find((item) => item.id === fileId) ?? null;
    if (driveFile?.id !== selectedDriveFile?.id) resetGenerationProgress();
    setSelectedDriveFile(driveFile);
    setWorkflowUrl("");
    setWorkflowName("");
    setWorkflowEmail("");
    setDriveMessage(null);
    if (driveFile) setFile(null);
  };

  const selectFile = useCallback((candidate: File | undefined | null) => {
    if (!candidate || localSelectionDisabled) return;
    if (file !== candidate || selectedDriveFile) resetGenerationProgress();
    setSelectedDriveFile(null);
    const error = validateFile(candidate);
    if (error) {
      setFile(null);
      setStatus("error");
      setMessage(error);
      return;
    }
    setFile(candidate);
    setWorkflowUrl("");
    setWorkflowName("");
    setWorkflowEmail("");
    setSelectedFolder(null);
    setFiles([]);
    setStatus("idle");
    setProgress(0);
    setMessage(null);
  }, [file?.name, localSelectionDisabled, selectedDriveFile]);

  const onInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    selectFile(e.target.files?.[0]);
    e.target.value = ""; // allow re-selecting the same file
  };

  const onDragEnter = (e: DragEvent) => {
    e.preventDefault();
    if (localSelectionDisabled) return;
    dragDepth.current += 1;
    setIsDragging(true);
  };
  const onDragLeave = (e: DragEvent) => {
    e.preventDefault();
    if (localSelectionDisabled) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setIsDragging(false);
  };
  const onDragOver = (e: DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = localSelectionDisabled ? "none" : "copy";
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    dragDepth.current = 0;
    setIsDragging(false);
    if (localSelectionDisabled) return;
    const files = e.dataTransfer.files;
    if (files.length > 1) {
      setStatus("error");
      setMessage("Please drop one video at a time.");
      return;
    }
    selectFile(files[0]);
  };

  const openPicker = () => {
    if (!localSelectionDisabled) inputRef.current?.click();
  };
  const onZoneKey = (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openPicker();
    }
  };

  const upload = () => {
    if (selectedDriveFile) {
      if (!isValidWorkflowUrl(workflowUrl) || !workflowName.trim() || !workflowEmail.trim()) {
        setDriveMessage("Enter a valid website URL, your name, and an email address.");
        return;
      }

      resetGenerationProgress();
      setStatus("uploading");
      setProgress(0);
      setDriveMessage(null);
      recordVideoTrigger();
      void syncVideosTriggeredToday();
      onActivity?.({
        category: "upload",
        status: "started",
        source: "Google Drive",
        title: "Drive video triggered",
        message: selectedDriveFile.name,
        metadata: { fileId: selectedDriveFile.id, fileName: selectedDriveFile.name },
      });

      void fetch(FILE_FETCH_WEBHOOK, {
        method: "POST",
        cache: "no-store",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          id: selectedDriveFile.id,
          name: selectedDriveFile.name,
          url: workflowUrl.trim(),
          userName: workflowName.trim(),
          email: workflowEmail.trim(),
        }),
      })
        .then(async (response) => {
          const text = await response.text();
          let data: unknown = text;
          try {
            data = text ? JSON.parse(text) : null;
          } catch {
            data = text;
          }
          if (!response.ok) throw new Error(`File fetch webhook returned HTTP ${response.status}`);
          setProgress(100);
          setStatus("success");
          setDriveMessage(`Selected file sent: ${selectedDriveFile.name}`);
          const executionId = extractExecutionId(data);
          startGenerationProgress({
            executionId,
            driveFileId: executionId ? null : selectedDriveFile.id,
            fileName: selectedDriveFile.name,
            source: "Google Drive",
            uploadedFile: null,
            response: data,
          });
          onActivity?.({
            category: "upload",
            status: "success",
            source: "Google Drive",
            title: "Drive video processed",
            message: selectedDriveFile.name,
            metadata: { fileId: selectedDriveFile.id, fileName: selectedDriveFile.name },
          });
          onUploaded?.(null, data);
        })
        .catch((error: unknown) => {
          setStatus("error");
          setDriveMessage(error instanceof Error ? error.message : "Could not send the selected file.");
          onActivity?.({
            category: "error",
            status: "error",
            source: "Google Drive",
            title: "Drive video trigger failed",
            message: error instanceof Error ? error.message : undefined,
            metadata: { fileId: selectedDriveFile.id, fileName: selectedDriveFile.name },
          });
        });
      return;
    }

    if (!file) return;
    if (!UPLOAD_ENDPOINT) {
      setStatus("error");
      setMessage("NEXT_PUBLIC_UPLOAD_ENDPOINT is not set. Add it to .env.local and restart the dev server.");
      return;
    }

    resetGenerationProgress();
    const form = new FormData();
    form.append(FIELD_NAME, file, file.name);
    form.append("filename", file.name);
    form.append("mimeType", file.type || "application/octet-stream");
    form.append("size", String(file.size));
    form.append("uploadedAt", new Date().toISOString());
    recordVideoTrigger();
    void syncVideosTriggeredToday();
    onActivity?.({
      category: "upload",
      status: "started",
      source: "Local",
      title: "Local video upload started",
      message: file.name,
      metadata: { fileName: file.name, size: file.size, type: file.type || "application/octet-stream" },
    });

    const xhr = new XMLHttpRequest();
    xhrRef.current = xhr;
    xhr.open("POST", UPLOAD_ENDPOINT, true);
    xhr.timeout = 0; // large videos can take a while
    if (UPLOAD_ENDPOINT.includes("ngrok")) xhr.setRequestHeader("ngrok-skip-browser-warning", "true");

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) setProgress(Math.min(99, Math.round((e.loaded / e.total) * 100)));
    };
    xhr.onload = () => {
      xhrRef.current = null;
      const { data, message: serverMsg } = messageFromResponse(xhr);
      if (xhr.status >= 200 && xhr.status < 300) {
        setProgress(100);
        setStatus("success");
        setMessage(
          serverMsg && serverMsg !== "success"
            ? serverMsg
            : `"${file.name}" uploaded. The n8n workflow will generate tests; they will appear in the file list.`,
        );
        onActivity?.({
          category: "upload",
          status: "success",
          source: "Local",
          title: "Local video uploaded",
          message: file.name,
          metadata: { fileName: file.name, size: file.size, type: file.type || "application/octet-stream" },
        });
        const executionId = extractExecutionId(data);
        const driveFileId = extractDriveFileId(data);
        startGenerationProgress({
          executionId,
          driveFileId: executionId ? null : driveFileId,
          fileName: file.name,
          source: "Local",
          uploadedFile: file,
          response: data,
        });
        onUploaded?.(file, data);
      } else {
        setStatus("error");
        const hint =
          xhr.status === 404
            ? " (Is the n8n workflow active? Test webhook URLs only work while 'Listen for test event' is running.)"
            : xhr.status === 413
              ? " (File is larger than the endpoint allows.)"
              : "";
        setMessage(`Upload failed: ${serverMsg ?? `HTTP ${xhr.status}`}${hint}`);
        onActivity?.({
          category: "error",
          status: "error",
          source: "Local",
          title: "Local video upload failed",
          message: serverMsg ?? `HTTP ${xhr.status}`,
          metadata: { fileName: file.name, httpStatus: xhr.status },
        });
      }
    };
    xhr.onerror = () => {
      xhrRef.current = null;
      setStatus("error");
      setMessage(
        "Network error during upload. Check the endpoint URL and that it allows CORS from this site (n8n Webhook → Options → Allowed Origins).",
      );
      onActivity?.({
        category: "error",
        status: "error",
        source: "Local",
        title: "Local upload network error",
        message: file.name,
      });
    };
    xhr.onabort = () => {
      xhrRef.current = null;
      setStatus("idle");
      setProgress(0);
      setMessage("Upload cancelled.");
    };

    setStatus("uploading");
    setProgress(0);
    setMessage(null);
    xhr.send(form);
  };

  const cancel = () => xhrRef.current?.abort();
  const reset = () => {
    resetGenerationProgress();
    setFile(null);
    setSelectedDriveFile(null);
    setWorkflowUrl("");
    setWorkflowName("");
    setWorkflowEmail("");
    setStatus("idle");
    setProgress(0);
    setMessage(null);
  };

  return (
    <section className="panel upload-panel">
      <header className="panel-header upload-panel-header">
        <div className="upload-header-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 15V3m-4 4 4-4 4 4" />
            <path d="M5 14v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4" />
          </svg>
        </div>
        <div className="panel-header-copy">
          <h2 className="card-title">Upload test recording</h2>
          <p className="panel-meta">Choose a Google Drive video or upload one from your device.</p>
        </div>
        {!UPLOAD_ENDPOINT && (
          <span className="config-chip">Device upload not configured</span>
        )}
      </header>

      <div className="panel-body upload-panel-body">
        <section className="upload-source-section" aria-labelledby="drive-source-title">
          <div className="upload-section-heading">
            <span className="upload-step-number" aria-hidden="true">01</span>
            <div>
              <h3 id="drive-source-title">Choose from Google Drive</h3>
              <p>Select a folder, then choose the video you want to test.</p>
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
                disabled={folderLoading || driveSelectionDisabled}
              >
                <option value="">
                  {folderLoading ? "Loading folders..." : folders.length ? "Select a folder" : "No folders available"}
                </option>
                {folders.map((folder) => (
                  <option key={folder.id} value={folder.id}>{folder.name}</option>
                ))}
              </select>
            </div>

            <div className="field-block">
              <label className="field-label" htmlFor="drive-file">Video file</label>
              <select
                id="drive-file"
                className="input select-input"
                value={selectedDriveFile?.id ?? ""}
                onChange={(event) => void selectDriveFile(event.target.value)}
                disabled={!selectedFolder || fileLoading || driveSelectionDisabled}
              >
                <option value="">
                  {fileLoading
                    ? "Loading files..."
                    : selectedFolder
                      ? files.length
                        ? "Select a video"
                        : "No files available"
                      : "Select a folder first"}
                </option>
                {files.map((driveFile) => {
                  const hasExistingTest = Boolean(findMatchingTestFile(driveFile.name, existingFiles));
                  return (
                    <option key={driveFile.id} value={driveFile.id}>
                      {driveFile.name}{hasExistingTest ? " · tests already generated" : ""}
                    </option>
                  );
                })}
              </select>
            </div>
          </div>

          {selectedFolder && (
            <div className="drive-selection-summary">
              <div>
                <span className="selection-label">Selected folder</span>
                <strong>{selectedFolder.name}</strong>
              </div>
              {selectedDriveFile && (
                <div className="min-w-0">
                  <span className="selection-label">Selected video</span>
                  <strong className="truncate" title={selectedDriveFile.name}>{selectedDriveFile.name}</strong>
                  {(selectedDriveFile.size || selectedDriveFile.type || selectedDriveFile.mimeType) && (
                    <span className="selection-meta">
                      {selectedDriveFile.size
                        ? typeof selectedDriveFile.size === "number"
                          ? formatBytes(selectedDriveFile.size)
                          : selectedDriveFile.size
                        : ""}
                      {selectedDriveFile.size && (selectedDriveFile.type || selectedDriveFile.mimeType) ? " · " : ""}
                      {selectedDriveFile.mimeType || selectedDriveFile.type || ""}
                    </span>
                  )}
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => selectDriveFile("")}
                    disabled={uploading}
                  >
                    Clear Drive selection
                  </button>
                </div>
              )}
            </div>
          )}

          {selectedDriveFile && (
            <div className="field-block workflow-url-field">
              <label className="field-label" htmlFor="workflow-url">Website URL to test</label>
              <input
                id="workflow-url"
                className="input"
                type="url"
                value={workflowUrl}
                onChange={(event) => {
                  setWorkflowUrl(event.target.value);
                  setDriveMessage(null);
                }}
                placeholder="https://example.com"
                autoComplete="url"
                disabled={uploading}
                aria-describedby="workflow-url-help"
              />
              <p id="workflow-url-help" className="helper-text">
                Enter the site URL for the workflow. Do not include account credentials.
              </p>
            </div>
          )}

          {selectedDriveFile && (
            <>
              <div className="drive-select-grid">
                <div className="field-block">
                  <label className="field-label" htmlFor="workflow-name">Your name</label>
                  <input
                    id="workflow-name"
                    className="input"
                    type="text"
                    value={workflowName}
                    onChange={(event) => {
                      setWorkflowName(event.target.value);
                      setDriveMessage(null);
                    }}
                    placeholder="Your name"
                    autoComplete="name"
                    disabled={uploading}
                  />
                </div>
                <div className="field-block">
                  <label className="field-label" htmlFor="workflow-email">Email address</label>
                  <input
                    id="workflow-email"
                    className="input"
                    type="email"
                    value={workflowEmail}
                    onChange={(event) => {
                      setWorkflowEmail(event.target.value);
                      setDriveMessage(null);
                    }}
                    placeholder="you@example.com"
                    autoComplete="email"
                    disabled={uploading}
                  />
                </div>
              </div>
              <p className="selection-mode-hint">
                <strong>Google Drive selected.</strong> Clear the selection to switch to a local video.
              </p>
            </>
          )}

          {driveMessage && (
            <p role="status" className="notice notice-neutral drive-notice">{driveMessage}</p>
          )}

          {selectedDriveExistingTest && selectedDriveFile && (
            <div className="notice notice-warning existing-test-notice" role="status">
              <p>
                <strong>Tests already generated</strong>
                A specification for <strong>{selectedDriveFile.name}</strong> already exists as{" "}
                <strong>{selectedDriveExistingTest.name}</strong>. Duplicate generation is not needed.
              </p>
              <div className="existing-test-actions">
                <button type="button" className="button button-secondary" onClick={() => onReviewGeneratedFile(selectedDriveExistingTest)}>
                  View existing test
                </button>
                <span>You can still trigger this video again if you intend to regenerate it.</span>
              </div>
            </div>
          )}

          {folderExistingTests.length > 0 && (
            <div className="notice notice-warning existing-test-notice" role="status">
              <p><strong>Existing tests found in this folder.</strong> Duplicate generation is not needed for these videos.</p>
              <ul className="existing-test-list">
                {folderExistingTests.map(({ key, videoName, testFile }) => (
                  <li key={key}>
                    <span><strong>{videoName}</strong> → {testFile.name}</span>
                    <button type="button" className="button button-secondary" onClick={() => onReviewGeneratedFile(testFile)}>
                      View test
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        <div className="upload-source-divider" aria-hidden="true"><span>OR</span></div>

        <section className="upload-source-section local-upload-section" aria-labelledby="local-source-title">
          <div className="upload-section-heading">
            <span className="upload-step-number" aria-hidden="true">02</span>
            <div>
              <h3 id="local-source-title">Upload from your device</h3>
              <p>Choose a video file or drag it into the area below.</p>
            </div>
          </div>

          {file && (
            <p className="selection-mode-hint">
              <strong>Local video selected.</strong> Remove it to switch to Google Drive.
            </p>
          )}

          <div
            role="button"
            tabIndex={0}
            aria-disabled={localSelectionDisabled}
            aria-label="Choose or drop a video file"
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
            <p className="dropzone-prompt">
              <strong>Browse files</strong> or drag and drop a video
            </p>
            <p className="helper-text">MP4, MOV, WEBM, MKV, AVI · up to {MAX_UPLOAD_MB} MB</p>
            <input ref={inputRef} type="file" accept={ACCEPT} className="hidden" onChange={onInputChange} disabled={localSelectionDisabled} />
          </div>

          {file && (
            <div className="file-summary">
              <div className="file-summary-icon" aria-hidden="true">VIDEO</div>
              <div className="min-w-0">
                <p className="file-name truncate" title={file.name}>{file.name}</p>
                <p className="file-meta">
                  {formatBytes(file.size)} · {file.type || getExtension(file.name).slice(1).toUpperCase() || "video"}
                </p>
              </div>
              {!uploading && status !== "success" && (
                <button type="button" onClick={reset} className="text-button">
                  Remove
                </button>
              )}
            </div>
          )}

          {localExistingTest && (
            <div className="notice notice-warning existing-test-notice" role="status">
              <p>
                <strong>Tests already generated</strong>
                A specification for <strong>{file?.name}</strong> already exists as{" "}
                <strong>{localExistingTest.name}</strong>. Duplicate generation is not needed.
              </p>
              <div className="existing-test-actions">
                <button type="button" className="button button-secondary" onClick={() => onReviewGeneratedFile(localExistingTest)}>
                  View existing test
                </button>
                <span>You can still upload again if you intend to regenerate it.</span>
              </div>
            </div>
          )}

          {uploading && (
            <div className="progress-block" aria-live="polite">
              {selectedDriveFile ? (
                <>
                  <div className="progress-labels">
                    <span>Sending video to the workflow…</span>
                  </div>
                  <div className="progress-track is-indeterminate" role="status" aria-label="Sending selected video to the workflow">
                    <div className="progress-value" />
                  </div>
                </>
              ) : (
                <>
                  <div className="progress-labels">
                    <span>{progress < 99 ? "Uploading…" : "Waiting for server…"}</span>
                    <span>{progress}%</span>
                  </div>
                  <div className="progress-track" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
                    <div className="progress-value" style={{ width: `${progress}%` }} />
                  </div>
                </>
              )}
            </div>
          )}

          {message && (
            <p
              role={status === "error" ? "alert" : "status"}
              className={`notice ${
                status === "error" ? "notice-error" : status === "success" ? "notice-success" : "notice-neutral"
              }`}
            >
              {message}
            </p>
          )}
        </section>

        {!(uploading && selectedDriveFile) && (
          <div className="upload-actions upload-actions-primary">
            {uploading ? (
              <button type="button" onClick={cancel} className="button button-secondary">
                Cancel
              </button>
            ) : status === "success" ? (
              <button type="button" onClick={reset} className="button button-secondary">
                Upload another
              </button>
            ) : (
              <button
                type="button"
                onClick={upload}
                disabled={selectedDriveFile
                  ? !isValidWorkflowUrl(workflowUrl)
                    || !workflowName.trim()
                    || !workflowEmail.trim()
                  : !file}
                className="button button-primary"
              >
                {localExistingTest || selectedDriveExistingTest
                  ? "Upload / trigger again"
                  : selectedDriveFile
                    ? "Send to workflow"
                    : file
                      ? "Upload video"
                      : "Select a video to continue"}
              </button>
            )}
          </div>
        )}
        {generationTracking && (
          <WorkflowProgressBar
            progress={
              generationTracking.executionId || generationTracking.driveFileId
                ? generationProgress.progress
                : UNTRACKED_GENERATION_PROGRESS
            }
            steps={GENERATION_STEPS}
            title="Generating tests"
            indeterminateWhileRunning={!generationTracking.executionId && !generationTracking.driveFileId}
            timedOut={generationProgress.timedOut}
            unavailable={generationProgress.unavailable}
          />
        )}
      </div>
    </section>
  );
}
