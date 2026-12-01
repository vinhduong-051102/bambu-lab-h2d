'use client';

import { CloseOutlined } from '@ant-design/icons';
import { Button, Flex, Image, Typography } from 'antd';
import { useEffect, useMemo } from 'react';

/** As many pictures as the gateway takes with one model or revision (MAX_ATTACHMENTS in the CAD routes) */
export const MAX_PASTED_IMAGES = 4;

const PICTURE_TYPE = /^image\/(png|jpeg|webp)$/;

/** A screenshot comes as "image.png": it gets a name the log can tell apart */
function named(file: File, now: Date): File {
  if (file.name && file.name !== 'image.png') return file;
  const stamp = now.toTimeString().slice(0, 8).replace(/:/g, '');
  return new File([file], `anh-dan-${stamp}.${file.type.split('/')[1].replace('jpeg', 'jpg')}`, { type: file.type });
}

/** Every PNG, JPEG or WebP picture on the clipboard (a screenshot, images copied from a page); none for a text paste */
export function pastedImages(data: Pick<DataTransfer, 'items'>, now = new Date()): File[] {
  return [...data.items]
    .filter((item) => item.kind === 'file' && PICTURE_TYPE.test(item.type))
    .map((item) => item.getAsFile())
    .filter((file): file is File => file !== null)
    .map((file) => named(file, now));
}

/** The first picture on the clipboard, or null for a text paste */
export function pastedImage(data: Pick<DataTransfer, 'items'>, now = new Date()): File | null {
  return pastedImages(data, now)[0] ?? null;
}

/** A picture as a data: URL, as the gateway takes it in JSON */
export const dataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Không đọc được ảnh đã chọn.'));
    reader.readAsDataURL(file);
  });

/** Thumbnails of the pictures going with a prompt, each with a button that drops it; nothing when there are none */
export function PictureThumbs({ images, onRemove, note }: { images: File[]; onRemove: (index: number) => void; note: string }) {
  // Freed when the pictures change
  const thumbs = useMemo(() => images.map((file) => URL.createObjectURL(file)), [images]);
  useEffect(() => () => thumbs.forEach((url) => URL.revokeObjectURL(url)), [thumbs]);
  if (!images.length) return null;
  return (
    <Flex gap={6} wrap>
      {thumbs.map((url, i) => (
        <div key={url} style={{ position: 'relative' }}>
          <Image src={url} width={64} height={64} style={{ objectFit: 'cover', borderRadius: 4 }} alt={images[i]?.name ?? `Ảnh ${i + 1}`} />
          <Button
            size="small"
            type="text"
            icon={<CloseOutlined />}
            title="Bỏ ảnh này"
            style={{ position: 'absolute', top: 0, right: 0, background: 'rgba(255,255,255,0.8)' }}
            onClick={() => onRemove(i)}
          />
        </div>
      ))}
      <Typography.Text type="secondary" style={{ alignSelf: 'center' }}>
        {images.length}/{MAX_PASTED_IMAGES} {note}
      </Typography.Text>
    </Flex>
  );
}
