"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { readAdminResponse, uploadArtworkImage } from "@/lib/admin-upload-client";
import { IMAGE_ACCEPT } from "@/lib/image-upload-policy";
import { rotateImage } from "@/lib/rotate-image";
import { getAdminPreviewUrl } from "@/lib/storage-image";
import type { ArtworkRow, Dictionary } from "@/lib/types";

type AdminDashboardProps = {
  artworks: ArtworkRow[];
  t: Dictionary;
};

type FormState = {
  id: string | null;
  title: string;
  description: string;
  medium: string;
  year: string;
  dimensions: string;
  currentImageUrl: string;
};

const COMMON_MEDIA = ["Painting", "Ceramics", "Drawing", "Mixed Media"];

export function AdminDashboard({ artworks, t }: AdminDashboardProps) {
  const formRef = useRef<HTMLFormElement | null>(null);
  const busyRef = useRef(false);
  const pendingUpload = useRef<{ key: string; receipt: string } | null>(null);
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [editingArtworkId, setEditingArtworkId] = useState<string | null>(null);
  const [artworkItems, setArtworkItems] = useState(() => artworks);

  const editingArtwork = useMemo(
    () => artworkItems.find((artwork) => artwork.id === editingArtworkId) ?? null,
    [artworkItems, editingArtworkId],
  );

  const formDefaults = useMemo<FormState>(
    () =>
      editingArtwork
        ? {
            id: editingArtwork.id,
            title: editingArtwork.title,
            description: editingArtwork.description ?? "",
            medium: editingArtwork.medium,
            year: String(editingArtwork.year),
            dimensions: editingArtwork.dimensions ?? "",
            currentImageUrl: editingArtwork.image_url,
          }
        : {
            id: null,
            title: "",
            description: "",
            medium: "",
            year: "",
            dimensions: "",
            currentImageUrl: "",
          },
    [editingArtwork],
  );

  async function handleSubmit(formData: FormData) {
    if (busyRef.current) return;
    busyRef.current = true;
    setError("");
    setStatusMessage(t.saving);
    setIsSubmitting(true);
    try {
      const selectedFile = formData.get("image");
      const file = selectedFile instanceof File && selectedFile.size > 0 ? selectedFile : null;
      const rotation = Number(formData.get("rotation") ?? 0);
      formData.delete("rotation");
      formData.delete("image");
      if (file || (rotation !== 0 && editingArtwork)) {
        const key = JSON.stringify([editingArtwork?.id, file?.name, file?.size, file?.lastModified, rotation]);
        if (pendingUpload.current?.key !== key) {
          setStatusMessage(t.uploading);
          const uploadFile = rotation !== 0
            ? await rotateImage(file ?? editingArtwork!.image_url, rotation, t.rotationError)
            : file!;
          pendingUpload.current = { key, receipt: await uploadArtworkImage(uploadFile, editingArtwork?.id, t) };
        }
        formData.set("uploadReceipt", pendingUpload.current.receipt);
      } else if (!editingArtwork) {
        throw new Error(t.imageRequired);
      }
      setStatusMessage(t.saving);
      const endpoint = editingArtwork ? `/api/admin/artworks/${editingArtwork.id}` : "/api/admin/artworks";
      const response = await fetch(endpoint, { method: editingArtwork ? "PATCH" : "POST", body: formData });
      const payload = await readAdminResponse<{ artwork?: ArtworkRow }>(response, t.saveError, t);
      if (!payload.artwork) throw new Error(t.saveError);
      const savedArtwork = payload.artwork;
      setArtworkItems((items) => editingArtwork
        ? items.map((artwork) => artwork.id === savedArtwork.id ? savedArtwork : artwork)
        : [savedArtwork, ...items.filter((artwork) => artwork.id !== savedArtwork.id)]);
      pendingUpload.current = null;
      setEditingArtworkId(null);
      setStatusMessage(editingArtwork ? t.updatedMessage : t.createdMessage);
      formRef.current?.reset();
    } catch (error) {
      setStatusMessage("");
      setError(error instanceof TypeError ? t.networkError : error instanceof Error ? error.message : t.saveError);
    } finally {
      busyRef.current = false;
      setIsSubmitting(false);
    }
  }

  async function handleDelete(artwork: ArtworkRow) {
    if (busyRef.current || !window.confirm(t.deleteConfirm)) return;
    busyRef.current = true;
    setIsSubmitting(true);
    setError("");
    setStatusMessage("");

    try {
      const response = await fetch(`/api/admin/artworks/${artwork.id}`, { method: "DELETE" });
      await readAdminResponse(response, t.deleteError, t);
      if (editingArtworkId === artwork.id) {
        setEditingArtworkId(null);
        pendingUpload.current = null;
      }
      setArtworkItems((items) => items.filter((item) => item.id !== artwork.id));
      setStatusMessage(t.deletedMessage);
    } catch (error) {
      setError(error instanceof TypeError ? t.networkError : error instanceof Error ? error.message : t.deleteError);
    } finally {
      busyRef.current = false;
      setIsSubmitting(false);
    }
  }

  return (
    <section className="mt-8 grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(320px,360px)] lg:items-start lg:gap-10">
      <div>
        <h2 className="font-heading text-3xl text-[var(--text-color)]">
          {editingArtwork ? t.editArtwork : t.uploadArtwork}
        </h2>

        <p className="mt-2 text-sm leading-6 text-[var(--muted-color)]">
          {t.uploadHelp}
        </p>

        {statusMessage ? (
          <p role="status" className="mt-4 border border-[var(--border-color)] px-4 py-3 text-sm text-[var(--text-color)]">
            {statusMessage}
          </p>
        ) : null}

        {error ? (
          <p role="alert" className="mt-4 border border-[var(--border-color)] px-4 py-3 text-sm text-[var(--error-color)]">
            {error}
          </p>
        ) : null}

        <ArtworkEditorForm
          key={editingArtworkId ?? "new-artwork"}
          defaultValues={formDefaults}
          formRef={formRef}
          isSubmitting={isSubmitting}
          onImageChange={() => { pendingUpload.current = null; }}
          onCancelEdit={() => {
            pendingUpload.current = null;
            setEditingArtworkId(null);
            setError("");
            setStatusMessage("");
            formRef.current?.reset();
          }}
          onSubmit={handleSubmit}
          showCancel={Boolean(editingArtwork)}
          t={t}
        />
      </div>

      <div>
        <h2 className="font-heading text-3xl text-[var(--text-color)]">
          {t.existingArtworks}
        </h2>

        <div className="mt-5 grid gap-4 sm:grid-cols-2 sm:gap-5 lg:grid-cols-1">
          {artworkItems.map((artwork) => (
            <article
              className="border border-[var(--border-color)] p-4"
              key={artwork.id}
            >
              <div className="mb-3 flex items-center justify-end gap-2">
                <button
                  className="icon-button"
                  disabled={isSubmitting}
                  onClick={() => {
                    pendingUpload.current = null;
                    setError("");
                    setStatusMessage("");
                    setEditingArtworkId(artwork.id);
                  }}
                  title={t.edit}
                  type="button"
                >
                  <PencilIcon />
                </button>
                <button
                  className="icon-button"
                  disabled={isSubmitting}
                  onClick={() => void handleDelete(artwork)}
                  title={t.delete}
                  type="button"
                >
                  <CloseIcon />
                </button>
              </div>

              <div className="art-plate">
                <img
                  alt={artwork.title}
                  className="h-auto max-h-64 w-full object-contain"
                  decoding="async"
                  loading="lazy"
                  src={getAdminPreviewUrl(artwork.image_url)}
                />
              </div>

              <h3 className="mt-4 font-heading text-2xl italic text-[var(--text-color)]">
                {artwork.title}
              </h3>
              <p className="mt-1 text-xs uppercase tracking-[0.16em] text-[var(--muted-color)]">
                {artwork.medium}, {artwork.year}
              </p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

type ArtworkEditorFormProps = {
  defaultValues: FormState;
  formRef: React.RefObject<HTMLFormElement | null>;
  isSubmitting: boolean;
  onCancelEdit: () => void;
  onImageChange: () => void;
  onSubmit: (formData: FormData) => Promise<void>;
  showCancel: boolean;
  t: Dictionary;
};

function ArtworkEditorForm({
  defaultValues,
  formRef,
  isSubmitting,
  onCancelEdit,
  onImageChange,
  onSubmit,
  showCancel,
  t,
}: ArtworkEditorFormProps) {
  const [rotation, setRotation] = useState(0);
  const [selectedImage, setSelectedImage] = useState<File | null>(null);
  const [selectedPreview, setSelectedPreview] = useState("");
  useEffect(() => {
    return () => { if (selectedPreview) URL.revokeObjectURL(selectedPreview); };
  }, [selectedPreview]);
  const previewUrl = selectedImage ? selectedPreview : defaultValues.currentImageUrl;
  function changeRotation(step: number) {
    setRotation((current) => (current + step + 360) % 360);
    onImageChange();
  }
  return (
    <form
      onReset={() => {
        setRotation(0);
        setSelectedImage(null);
        setSelectedPreview("");
      }}
      onSubmit={(event) => {
        event.preventDefault();
        void onSubmit(new FormData(event.currentTarget));
      }}
      className="mt-6 space-y-5"
      key={defaultValues.id ?? "new-artwork"}
      ref={formRef}
    >
      <fieldset disabled={isSubmitting} className="space-y-5">
        <input type="hidden" name="rotation" value={rotation} />
        <div className="space-y-2">
          <label className="ui-label" htmlFor="image">
            {t.image}
          </label>
          <input
            className="ui-file-input"
            id="image"
            name="image"
            type="file"
            accept={IMAGE_ACCEPT}
            required={!showCancel}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0] ?? null;
              setSelectedImage(file);
              setSelectedPreview(file ? URL.createObjectURL(file) : "");
              setRotation(0);
              onImageChange();
            }}
          />
          {previewUrl ? (
            <div className="art-plate mt-4 aspect-square max-w-xs overflow-hidden">
              <img
                alt={defaultValues.title}
                className="h-full w-full object-contain"
                decoding="async"
                src={getAdminPreviewUrl(previewUrl)}
                style={{ height: "100%", transform: `rotate(${rotation}deg)` }}
              />
            </div>
          ) : null}
          {previewUrl ? (
            <>
              <div className="flex flex-wrap gap-2">
                <button className="ui-button ui-button-muted" type="button" onClick={() => changeRotation(-90)}>
                  ↶ {t.rotateLeft}
                </button>
                <button className="ui-button ui-button-muted" type="button" onClick={() => changeRotation(90)}>
                  ↷ {t.rotateRight}
                </button>
                <button className="ui-button ui-button-muted" type="button" disabled={rotation === 0} onClick={() => changeRotation(-rotation)}>
                  {t.resetRotation}
                </button>
              </div>
              <p className="text-sm text-[var(--muted-color)]">{t.rotationHelp}</p>
            </>
          ) : null}
        </div>

        <div className="grid gap-4 sm:grid-cols-2 sm:gap-5">
          <div className="space-y-2">
            <label className="ui-label" htmlFor="title">
              {t.title}
            </label>
            <input
              className="ui-input"
              defaultValue={defaultValues.title}
              id="title"
              name="title"
              maxLength={300}
              required
              type="text"
            />
          </div>

          <div className="space-y-2">
            <label className="ui-label" htmlFor="year">
              {t.year}
            </label>
            <input
              className="ui-input"
              defaultValue={defaultValues.year}
              id="year"
              name="year"
              min={1}
              max={9999}
              required
              type="number"
            />
          </div>

          <div className="space-y-2">
            <label className="ui-label" htmlFor="medium">
              {t.medium}
            </label>
            <input
              className="ui-input"
              defaultValue={defaultValues.medium}
              id="medium"
              list="medium-options"
              name="medium"
              maxLength={100}
              required
              type="text"
            />
            <datalist id="medium-options">
              {COMMON_MEDIA.map((medium) => (
                <option key={medium} value={medium} />
              ))}
            </datalist>
          </div>

          <div className="space-y-2">
            <label className="ui-label" htmlFor="dimensions">
              {t.dimensions}
            </label>
            <input
              className="ui-input"
              defaultValue={defaultValues.dimensions}
              id="dimensions"
              name="dimensions"
              maxLength={100}
              type="text"
            />
          </div>
        </div>

        <div className="space-y-2">
          <label className="ui-label" htmlFor="description">
            {t.description}
          </label>
          <textarea
            className="ui-textarea"
            defaultValue={defaultValues.description}
            id="description"
            name="description"
            maxLength={10000}
            rows={6}
          />
        </div>

        <div className="flex flex-wrap gap-3">
          <button className="ui-button" disabled={isSubmitting} type="submit">
            {isSubmitting ? t.saving : showCancel ? t.saveChanges : t.addArtwork}
          </button>

          {showCancel ? (
            <button
              className="ui-button ui-button-muted"
              onClick={onCancelEdit}
              type="button"
            >
              {t.cancel}
            </button>
          ) : null}
        </div>
      </fieldset>
    </form>
  );
}

function PencilIcon() {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="14"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.8"
      viewBox="0 0 24 24"
      width="14"
    >
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="14"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.8"
      viewBox="0 0 24 24"
      width="14"
    >
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}
