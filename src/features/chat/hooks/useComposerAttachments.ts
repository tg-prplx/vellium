import { useRef, useState, type ChangeEvent, type ClipboardEvent } from "react";
import { api } from "../../../shared/api";
import type { FileAttachment } from "../../../shared/types/contracts";
import { guessMimeType } from "../utils";

function buildClipboardFilename(file: File, index: number): string {
  const original = String(file.name || "").trim();
  if (original) return original;
  const type = String(file.type || "").toLowerCase();
  const ext = type.startsWith("image/")
    ? type.slice("image/".length).replace(/[^a-z0-9]+/gi, "") || "png"
    : "bin";
  return `pasted-image-${Date.now()}-${index + 1}.${ext}`;
}

async function readFileAsBase64(file: File): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      resolve(result.split(",")[1] || result);
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export function useComposerAttachments(setErrorText: (message: string) => void) {
  const [attachments, setAttachments] = useState<FileAttachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  async function uploadComposerFiles(files: File[]) {
    if (!files.length) return;
    setUploading(true);
    try {
      for (const [index, file] of files.entries()) {
        const uploadFile = file.name
          ? file
          : new File([file], buildClipboardFilename(file, index), { type: file.type || "image/png" });
        const base64 = await readFileAsBase64(uploadFile);
        const attachment = await api.uploadFile(base64, uploadFile.name);
        const mimeType = attachment.mimeType || file.type || guessMimeType(file.name);
        const normalizedAttachment: FileAttachment = {
          ...attachment,
          mimeType
        };
        if (attachment.type === "image") {
          normalizedAttachment.dataUrl = `data:${mimeType};base64,${base64}`;
        }
        setAttachments((prev) => [...prev, normalizedAttachment]);
      }
    } catch (error) {
      setErrorText(String(error));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    await uploadComposerFiles(files);
  }

  function handleComposerPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const items = Array.from(e.clipboardData?.items || []);
    const imageFiles = items
      .filter((item) => item.kind === "file" && String(item.type || "").startsWith("image/"))
      .map((item) => item.getAsFile())
      .filter((item): item is File => Boolean(item));

    if (imageFiles.length === 0) return;
    e.preventDefault();
    setErrorText("");
    void uploadComposerFiles(imageFiles);
  }

  function removeAttachment(id: string) {
    setAttachments((prev) => prev.filter((attachment) => attachment.id !== id));
  }

  return {
    attachments,
    setAttachments,
    uploading,
    fileInputRef,
    uploadComposerFiles,
    handleFileUpload,
    handleComposerPaste,
    removeAttachment
  };
}
