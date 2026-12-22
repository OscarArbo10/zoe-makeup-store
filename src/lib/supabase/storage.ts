import { createClient } from "./client";

const BUCKET_NAME = "product-images";
const MAX_INPUT_FILE_SIZE = 15 * 1024 * 1024; // 15 MB entrada (se comprime antes de subir)
const MAX_UPLOAD_FILE_SIZE = 5 * 1024 * 1024; // 5 MB máximo final
const MAX_IMAGE_DIMENSION = 1600;
const COMPRESS_THRESHOLD_BYTES = 2 * 1024 * 1024;

const ALLOWED_MIME_TO_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/heic": "heic",
  "image/heif": "heif",
};

const EXT_TO_MIME: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  avif: "image/avif",
  heic: "image/heic",
  heif: "image/heif",
};

const STANDARD_UPLOAD_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/avif": "avif",
};

function resolveMimeType(file: File): string | null {
  const normalized = file.type?.toLowerCase().trim();
  if (normalized && ALLOWED_MIME_TO_EXT[normalized]) {
    return normalized;
  }
  const ext = file.name.split(".").pop()?.toLowerCase().trim() ?? "";
  return EXT_TO_MIME[ext] ?? null;
}

async function decodeImageDimensionsAndDraw(
  file: File
): Promise<{ blob: Blob; contentType: string; ext: string } | null> {
  let width = 0;
  let height = 0;
  let drawSource: CanvasImageSource | null = null;
  let bitmapToClose: ImageBitmap | null = null;
  let objectUrl: string | null = null;

  try {
    if (typeof createImageBitmap === "function") {
      try {
        const bitmap = await createImageBitmap(file);
        width = bitmap.width;
        height = bitmap.height;
        drawSource = bitmap;
        bitmapToClose = bitmap;
      } catch {
        drawSource = null;
      }
    }

    if (!drawSource && typeof Image !== "undefined") {
      objectUrl = URL.createObjectURL(file);
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("decode_failed"));
        el.src = objectUrl!;
      });
      width = img.naturalWidth || img.width;
      height = img.naturalHeight || img.height;
      drawSource = img;
    }

    if (!drawSource || width <= 0 || height <= 0) {
      return null;
    }

    const mime = resolveMimeType(file) ?? "image/jpeg";
    const isHeic = mime === "image/heic" || mime === "image/heif";
    const needsResize =
      width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION;
    const needsCompress =
      isHeic || needsResize || file.size > COMPRESS_THRESHOLD_BYTES;

    if (!needsCompress && STANDARD_UPLOAD_EXT[mime]) {
      return null;
    }

    const scale = needsResize
      ? Math.min(MAX_IMAGE_DIMENSION / width, MAX_IMAGE_DIMENSION / height)
      : 1;
    const targetWidth = Math.max(1, Math.round(width * scale));
    const targetHeight = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    ctx.drawImage(drawSource, 0, 0, targetWidth, targetHeight);

    const outputType = mime === "image/png" && !isHeic && file.size <= COMPRESS_THRESHOLD_BYTES
      ? "image/png"
      : "image/jpeg";
    const outputExt = outputType === "image/png" ? "png" : "jpg";

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, outputType, 0.85)
    );
    if (!blob) return null;

    return { blob, contentType: outputType, ext: outputExt };
  } catch {
    return null;
  } finally {
    if (bitmapToClose) {
      bitmapToClose.close();
    }
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  }
}

async function prepareImageForUpload(
  file: File
): Promise<{ body: Blob; contentType: string; ext: string }> {
  const mime = resolveMimeType(file);
  if (!mime) {
    throw new Error(
      "Formato de imagen no permitido. Usa JPG, PNG, WebP, AVIF o HEIC."
    );
  }

  if (file.size <= 0 || file.size > MAX_INPUT_FILE_SIZE) {
    throw new Error("La imagen no puede superar los 15 MB.");
  }

  const isHeic = mime === "image/heic" || mime === "image/heif";
  const converted = await decodeImageDimensionsAndDraw(file);

  if (converted) {
    if (converted.blob.size > MAX_UPLOAD_FILE_SIZE) {
      throw new Error(
        "La imagen sigue superando 5 MB incluso tras comprimirla. Usa una foto más liviana."
      );
    }
    return {
      body: converted.blob,
      contentType: converted.contentType,
      ext: converted.ext,
    };
  }

  if (isHeic) {
    throw new Error(
      "Tu navegador no pudo convertir esta foto HEIC. Cambia el formato a JPG/PNG o toma una captura."
    );
  }

  const safeExt = STANDARD_UPLOAD_EXT[mime];
  if (!safeExt) {
    throw new Error(
      "Formato de imagen no permitido. Usa JPG, PNG, WebP o AVIF."
    );
  }

  if (file.size > MAX_UPLOAD_FILE_SIZE) {
    throw new Error("La imagen no puede superar los 5 MB.");
  }

  return {
    body: file,
    contentType: mime === "image/jpg" ? "image/jpeg" : mime,
    ext: safeExt,
  };
}

export async function uploadProductImage(
  file: File,
  folder: "products" | "shades" = "products"
): Promise<string> {
  const prepared = await prepareImageForUpload(file);

  const supabase = createClient();
  const fileName = `${folder}/${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 9)}.${prepared.ext}`;

  const { error: uploadError } = await supabase.storage
    .from(BUCKET_NAME)
    .upload(fileName, prepared.body, {
      cacheControl: "31536000",
      contentType: prepared.contentType,
      upsert: false,
    });

  if (uploadError) {
    throw new Error(uploadError.message);
  }

  const {
    data: { publicUrl },
  } = supabase.storage.from(BUCKET_NAME).getPublicUrl(fileName);

  return publicUrl;
}

/**
 * Elimina archivos del bucket `product-images` a partir de sus URLs públicas.
 * Operación best-effort para evitar imágenes huérfanas sin bloquear al usuario.
 */
export async function deleteProductImages(
  urls: (string | null | undefined)[]
): Promise<void> {
  const marker = `/storage/v1/object/public/${BUCKET_NAME}/`;
  const paths = Array.from(
    new Set(
      urls
        .filter((u): u is string => typeof u === "string" && u.includes(marker))
        .map((u) => {
          const idx = u.indexOf(marker);
          const raw = u.slice(idx + marker.length).split("?")[0];
          try {
            return decodeURIComponent(raw);
          } catch {
            return raw;
          }
        })
        .filter(Boolean)
    )
  );

  if (paths.length === 0) return;

  try {
    const supabase = createClient();
    await supabase.storage.from(BUCKET_NAME).remove(paths);
  } catch {
    // Limpieza best-effort
  }
}
