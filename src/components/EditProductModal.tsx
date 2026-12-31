import React, { useEffect, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import {
  ImagePlus,
  Link2,
  ListChecks,
  Plus,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { formatMoneyFromUsdCents, GLOBAL_DESTINATIONS } from '../lib/currency';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  MAX_PRODUCT_PHOTOS,
  optimizeImageFile,
  uploadProductPhoto,
  validateImageFile,
} from '../lib/imageUpload';
import type {
  CurrencyCode,
  Product,
  ProductCategory,
  ProductPhoto,
  ProductSpec,
} from '../types/marketplace';

const CATEGORIES: ProductCategory[] = [
  'Lighting',
  'Audio',
  'Horology',
  'Ceramics',
  'Travel Carry',
  'Home Objects',
];

const MAX_PRODUCT_SPECS = 20;
const QUICK_SPEC_PRESETS = [
  'Material',
  'Dimensions',
  'Weight',
  'Power / Voltage',
  'Finish',
  'Warranty',
];

interface EditablePhoto {
  id: string;
  existingDocId?: string;
  file?: File;
  url: string;
  name: string;
}

interface EditableSpec {
  id: string;
  label: string;
  value: string;
}

interface EditProductModalProps {
  product: Product;
  currency: CurrencyCode;
  ownerUid: string;
  onClose: () => void;
  onSaved: (message: string) => Promise<void> | void;
}

export function EditProductModal({
  product,
  currency,
  ownerUid,
  onClose,
  onSaved,
}: EditProductModalProps) {
  const [title, setTitle] = useState(product.title);
  const [category, setCategory] = useState<ProductCategory>(product.category);
  const [priceUsd, setPriceUsd] = useState(
    (product.priceUsdCents / 100).toFixed(2).replace(/\.00$/, '')
  );
  const [originCountry, setOriginCountry] = useState(product.originCountry);
  const [originCity, setOriginCity] = useState(product.originCity);
  const [weightKg, setWeightKg] = useState(String(product.shippingWeightKg));
  const [stock, setStock] = useState(String(product.stock));
  const [visualVariant, setVisualVariant] = useState(product.visualVariant || 'atelier-object');
  const [status, setStatus] = useState<'active' | 'archived'>(product.status || 'active');
  const [featured, setFeatured] = useState(Boolean(product.featured));
  const [description, setDescription] = useState(product.description);
  const [tagsText, setTagsText] = useState((product.tags || []).join(', '));

  const [photos, setPhotos] = useState<EditablePhoto[]>([]);
  const [initialPhotoDocIds, setInitialPhotoDocIds] = useState<string[]>([]);
  const [photosModified, setPhotosModified] = useState(false);
  const [loadingPhotos, setLoadingPhotos] = useState(true);
  const [processingPhotos, setProcessingPhotos] = useState(false);
  const [showUrlFallback, setShowUrlFallback] = useState(false);
  const [imageUrlInput, setImageUrlInput] = useState(product.imageUrl || '');
  const [photoError, setPhotoError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [specs, setSpecs] = useState<EditableSpec[]>(() =>
    (product.specs || []).map((s, idx) => ({
      id: `spec-${idx}-${Date.now().toString(36)}`,
      label: s.label,
      value: s.value,
    }))
  );
  const [specError, setSpecError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const loadExistingPhotos = async () => {
      setLoadingPhotos(true);
      try {
        const q = query(
          collection(db, `products/${product.id}/photos`),
          orderBy('order', 'asc'),
          limit(MAX_PRODUCT_PHOTOS)
        );
        const snap = await getDocs(q);
        if (!active) return;
        const rows = snap.docs.map((d) => ({
          ...(d.data() as Omit<ProductPhoto, 'id'>),
          id: d.id,
        }));
        setInitialPhotoDocIds(rows.map((r) => r.id));
        if (rows.length > 0) {
          setPhotos(
            rows.map((r, idx) => ({
              id: r.id,
              existingDocId: r.id,
              url: r.url,
              name: `Photo ${idx + 1}`,
            }))
          );
          setImageUrlInput('');
        } else if (product.imageUrl) {
          setPhotos([
            {
              id: `cover-${Date.now().toString(36)}`,
              url: product.imageUrl,
              name: 'Cover photo',
            },
          ]);
          setImageUrlInput('');
        } else {
          setPhotos([]);
        }
      } catch (error) {
        console.warn('Could not load existing product photos for edit:', error);
      } finally {
        if (active) setLoadingPhotos(false);
      }
    };
    void loadExistingPhotos();
    return () => {
      active = false;
    };
  }, [product.id, product.imageUrl]);

  const handlePhotoFiles = async (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;
    setPhotoError(null);

    const remainingSlots = MAX_PRODUCT_PHOTOS - photos.length;
    if (remainingSlots <= 0) {
      setPhotoError(`Maximum ${MAX_PRODUCT_PHOTOS} photos per item.`);
      return;
    }

    const candidates = incoming.slice(0, remainingSlots);
    if (incoming.length > remainingSlots) {
      setPhotoError(`Only ${MAX_PRODUCT_PHOTOS} photos allowed; added the first ${remainingSlots}.`);
    }

    setProcessingPhotos(true);
    try {
      const added: EditablePhoto[] = [];
      for (const file of candidates) {
        const invalid = validateImageFile(file);
        if (invalid) {
          setPhotoError(invalid);
          continue;
        }
        const { dataUrl } = await optimizeImageFile(file);
        added.push({
          id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
          file,
          url: dataUrl,
          name: file.name,
        });
      }
      if (added.length > 0) {
        setPhotos((prev) => [...prev, ...added].slice(0, MAX_PRODUCT_PHOTOS));
        setPhotosModified(true);
      }
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : 'Unable to process selected photo.');
    } finally {
      setProcessingPhotos(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSetCoverPhoto = (photoId: string) => {
    setPhotos((prev) => {
      const target = prev.find((p) => p.id === photoId);
      if (!target) return prev;
      return [target, ...prev.filter((p) => p.id !== photoId)];
    });
    setPhotosModified(true);
  };

  const handleRemovePhoto = (photoId: string) => {
    setPhotos((prev) => prev.filter((p) => p.id !== photoId));
    setPhotosModified(true);
    setPhotoError(null);
  };

  const handleAddSpec = (presetLabel = '') => {
    setSpecError(null);
    if (specs.length >= MAX_PRODUCT_SPECS) {
      setSpecError(`Maximum ${MAX_PRODUCT_SPECS} specifications per listing.`);
      return;
    }
    setSpecs((prev) => [
      ...prev,
      {
        id: `spec-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        label: presetLabel,
        value: '',
      },
    ]);
  };

  const handleUpdateSpec = (specId: string, patch: Partial<Pick<EditableSpec, 'label' | 'value'>>) => {
    setSpecError(null);
    setSpecs((prev) => prev.map((s) => (s.id === specId ? { ...s, ...patch } : s)));
  };

  const handleRemoveSpec = (specId: string) => {
    setSpecError(null);
    setSpecs((prev) => prev.filter((s) => s.id !== specId));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setPhotoError(null);
    setSpecError(null);

    const trimmedTitle = title.trim();
    const trimmedDesc = description.trim();
    const trimmedCountry = originCountry.trim();
    const trimmedCity = originCity.trim();
    const priceCents = Math.round(parseFloat(priceUsd) * 100);
    const weightVal = parseFloat(weightKg);
    const stockInt = parseInt(stock, 10);

    if (trimmedTitle.length < 2 || trimmedTitle.length > 120) {
      setFormError('Title must be between 2 and 120 characters.');
      return;
    }
    if (trimmedDesc.length < 10 || trimmedDesc.length > 1500) {
      setFormError('Description must be between 10 and 1500 characters.');
      return;
    }
    if (!Number.isFinite(priceCents) || priceCents < 100 || priceCents > 50000000) {
      setFormError('Enter a valid USD price ($1.00 or more).');
      return;
    }
    if (trimmedCountry.length < 2 || trimmedCity.length < 2) {
      setFormError('Origin country and city must be at least 2 characters.');
      return;
    }
    if (!Number.isFinite(weightVal) || weightVal <= 0 || weightVal > 500) {
      setFormError('Weight must be between 0.1 and 500 kg.');
      return;
    }
    if (!Number.isInteger(stockInt) || stockInt < 0 || stockInt > 100000) {
      setFormError('Stock must be a whole number (0 or higher).');
      return;
    }

    const trimmedUrl = imageUrlInput.trim();
    if (
      photos.length === 0 &&
      trimmedUrl &&
      !/^(https?:\/\/|\/|data:image\/(jpeg|jpg|png|webp);base64,).+$/.test(trimmedUrl)
    ) {
      setPhotoError('Please enter a valid image link starting with https:// or upload a photo.');
      return;
    }

    const normalizedSpecs: ProductSpec[] = [];
    for (let i = 0; i < specs.length; i += 1) {
      const label = specs[i].label.trim();
      const value = specs[i].value.trim();
      if (!label && !value) continue;
      if (!label || !value) {
        setSpecError(`Specification #${i + 1} needs both a spec name and a value.`);
        return;
      }
      normalizedSpecs.push({
        label: label.slice(0, 60),
        value: value.slice(0, 180),
      });
    }

    const tags = tagsText
      .split(',')
      .map((t) => t.trim().toLowerCase().slice(0, 40))
      .filter(Boolean)
      .slice(0, 6);
    if (tags.length === 0) tags.push(category.toLowerCase());

    setSaving(true);
    try {
      const finalPhotoUrls: string[] = [];
      const hasNewFiles = photos.some((p) => Boolean(p.file));

      if (photosModified || hasNewFiles) {
        for (let i = 0; i < photos.length; i += 1) {
          const item = photos[i];
          if (item.file) {
            setSaveStatus(`Uploading photo ${i + 1} of ${photos.length}...`);
            const url = await uploadProductPhoto({
              file: item.file,
              userId: ownerUid,
              productId: product.id,
              index: `edit-${Date.now().toString(36).slice(-4)}-${i}`,
            });
            finalPhotoUrls.push(url);
          } else {
            finalPhotoUrls.push(item.url);
          }
        }
      }

      setSaveStatus('Saving listing changes...');

      const nextCoverImageUrl =
        photosModified || hasNewFiles
          ? finalPhotoUrls[0] || trimmedUrl.slice(0, 180000) || ''
          : photos[0]?.url || trimmedUrl.slice(0, 180000) || product.imageUrl || '';

      const batch = writeBatch(db);
      batch.update(doc(db, 'products', product.id), {
        title: trimmedTitle,
        category,
        description: trimmedDesc,
        priceUsdCents: priceCents,
        originCountry: trimmedCountry.slice(0, 80),
        originCity: trimmedCity.slice(0, 80),
        shippingWeightKg: weightVal,
        stock: stockInt,
        imageUrl: nextCoverImageUrl,
        visualVariant,
        tags,
        featured,
        status,
        specs: normalizedSpecs.slice(0, MAX_PRODUCT_SPECS),
        updatedAt: serverTimestamp(),
      });

      if (photosModified || hasNewFiles) {
        initialPhotoDocIds.forEach((docId) => {
          batch.delete(doc(db, 'products', product.id, 'photos', docId));
        });
        const suffix = Date.now().toString(36).slice(-4);
        finalPhotoUrls.slice(0, MAX_PRODUCT_PHOTOS).forEach((url, idx) => {
          const photoId = `photo-${idx + 1}-${suffix}`;
          batch.set(doc(db, 'products', product.id, 'photos', photoId), {
            productId: product.id,
            ownerId: ownerUid,
            url,
            order: idx,
            createdAt: serverTimestamp(),
          });
        });
      }

      await batch.commit();
      await onSaved(`Updated "${trimmedTitle}".`);
      onClose();
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.UPDATE, `products/${product.id}`);
      } catch {
        // Structured context logged
      }
      setFormError(
        error instanceof Error ? error.message : 'Unable to save listing changes right now.'
      );
    } finally {
      setSaving(false);
      setSaveStatus(null);
    }
  };

  const countryOptions = GLOBAL_DESTINATIONS.some((d) => d.name === originCountry)
    ? GLOBAL_DESTINATIONS
    : [{ name: originCountry, code: 'INTL' }, ...GLOBAL_DESTINATIONS];

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Edit ${product.title}`}
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-2xl max-h-[92vh] overflow-y-auto bg-[#FFFDF9] border border-[#D4C5B2] rounded-t-3xl sm:rounded-3xl p-5 sm:p-7 space-y-5 shadow-[0_32px_90px_-15px_rgba(0,0,0,0.85)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-[#DFD3C3]">
          <div>
            <p className="text-xs tracking-[0.12em] uppercase text-[#B85312]">Edit Listed Item</p>
            <h2 className="mt-1 text-xl font-semibold text-[#231108] truncate max-w-md">
              {product.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-[#F5EFE6] border border-[#D4C5B2] text-[#624B3B] hover:text-[#231108] hover:border-[#B85312] cursor-pointer"
            aria-label="Close edit modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {formError && (
            <div className="p-3 bg-[#B85312]/12 border border-[#B85312]/45 rounded-xl text-xs text-[#196432]">
              {formError}
            </div>
          )}

          <div>
            <label className="block text-xs text-[#624B3B] mb-1">Product Title</label>
            <input
              type="text"
              required
              maxLength={120}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full px-3 py-2.5 text-sm text-[#231108] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl focus:outline-none focus:border-[#B85312]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-[#624B3B] mb-1">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as ProductCategory)}
                className="w-full px-3 py-2.5 text-sm text-[#231108] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl"
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c} className="bg-[#FFFDF9] text-[#231108]">
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-[#624B3B] mb-1">Base Price (USD)</label>
              <input
                type="number"
                min="1"
                step="0.01"
                required
                value={priceUsd}
                onChange={(e) => setPriceUsd(e.target.value)}
                className="w-full px-3 py-2.5 text-sm font-mono-data text-[#231108] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl"
              />
            </div>
          </div>

          {currency !== 'USD' && Number.isFinite(parseFloat(priceUsd)) && (
            <p className="text-xs text-[#B85312]">
              Shoppers in {currency} will see{' '}
              {formatMoneyFromUsdCents(Math.round(parseFloat(priceUsd) * 100), currency)}
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-[#624B3B] mb-1">Origin Country</label>
              <select
                value={originCountry}
                onChange={(e) => setOriginCountry(e.target.value)}
                className="w-full px-3 py-2.5 text-sm text-[#231108] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl"
              >
                {countryOptions.map((d) => (
                  <option key={d.name} value={d.name} className="bg-[#FFFDF9] text-[#231108]">
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-[#624B3B] mb-1">Origin City</label>
              <input
                type="text"
                required
                maxLength={80}
                value={originCity}
                onChange={(e) => setOriginCity(e.target.value)}
                className="w-full px-3 py-2.5 text-sm text-[#231108] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs text-[#624B3B] mb-1">Weight (kg)</label>
              <input
                type="number"
                step="0.1"
                min="0.1"
                max="500"
                required
                value={weightKg}
                onChange={(e) => setWeightKg(e.target.value)}
                className="w-full px-3 py-2.5 text-sm font-mono-data text-[#231108] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs text-[#624B3B] mb-1">Stock</label>
              <input
                type="number"
                min="0"
                max="100000"
                required
                value={stock}
                onChange={(e) => setStock(e.target.value)}
                className="w-full px-3 py-2.5 text-sm font-mono-data text-[#231108] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs text-[#624B3B] mb-1">Visual Plate</label>
              <select
                value={visualVariant}
                onChange={(e) => setVisualVariant(e.target.value)}
                className="w-full px-3 py-2.5 text-sm text-[#231108] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl"
              >
                <option value="atelier-object" className="bg-[#FFFDF9]">Atelier</option>
                <option value="speaker" className="bg-[#FFFDF9]">Audio</option>
                <option value="pen" className="bg-[#FFFDF9]">Instrument</option>
                <option value="textile" className="bg-[#FFFDF9]">Textile</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div>
              <label className="block text-xs text-[#624B3B] mb-1">Visibility</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as 'active' | 'archived')}
                className="w-full px-3 py-2.5 text-sm text-[#231108] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl"
              >
                <option value="active" className="bg-[#FFFDF9]">Active (Visible in Store)</option>
                <option value="archived" className="bg-[#FFFDF9]">Archived (Hidden from Shop)</option>
              </select>
            </div>
            <label className="flex items-center gap-3 px-3 py-2.5 mt-0 sm:mt-5 bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl cursor-pointer">
              <input
                type="checkbox"
                checked={featured}
                onChange={(e) => setFeatured(e.target.checked)}
                className="w-4 h-4 accent-[#B85312] rounded cursor-pointer"
              />
              <span className="text-xs font-medium text-[#231108]">
                Feature in Hero Spotlight
              </span>
            </label>
          </div>

          {/* Product Photos */}
          <div className="pt-2 border-t border-[#DFD3C3] space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="block text-xs font-medium text-[#231108]">
                Product Photos ({photos.length}/{MAX_PRODUCT_PHOTOS})
              </label>
              <button
                type="button"
                onClick={() => setShowUrlFallback((prev) => !prev)}
                className="inline-flex items-center gap-1 text-[11px] text-[#B85312] hover:text-[#231108] cursor-pointer"
              >
                <Link2 className="w-3 h-3" />
                <span>{showUrlFallback ? 'Hide URL input' : 'Or paste image URL'}</span>
              </button>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              onChange={(e) => {
                if (e.target.files) void handlePhotoFiles(e.target.files);
              }}
              className="hidden"
            />

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={processingPhotos || photos.length >= MAX_PRODUCT_PHOTOS}
              className="w-full p-3.5 rounded-2xl border border-dashed border-[#D4C5B2] bg-[#F5EFE6] hover:border-[#B85312]/70 disabled:opacity-50 text-center transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-center gap-2 text-xs text-[#231108]">
                {processingPhotos ? (
                  <Upload className="w-4 h-4 animate-pulse text-[#B85312]" />
                ) : (
                  <ImagePlus className="w-4 h-4 text-[#B85312]" />
                )}
                <span>
                  {processingPhotos
                    ? 'Optimizing photos...'
                    : photos.length >= MAX_PRODUCT_PHOTOS
                      ? `Maximum ${MAX_PRODUCT_PHOTOS} photos reached`
                      : 'Add or replace product photos'}
                </span>
              </div>
            </button>

            {photoError && <p className="text-xs text-[#196432]">{photoError}</p>}

            {loadingPhotos ? (
              <p className="text-xs text-[#7A6252]">Loading current photos...</p>
            ) : (
              photos.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {photos.map((photo, idx) => (
                    <div
                      key={photo.id}
                      className={`relative aspect-square rounded-xl overflow-hidden bg-[#F5EFE6] border ${
                        idx === 0 ? 'border-[#B85312]' : 'border-[#D4C5B2]'
                      }`}
                    >
                      <img
                        src={photo.url}
                        alt={photo.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                      <button
                        type="button"
                        onClick={() => handleRemovePhoto(photo.id)}
                        className="absolute top-1.5 right-1.5 w-6 h-6 rounded-lg bg-[#F5EFE6]/90 text-[#231108] hover:text-[#A0460E] flex items-center justify-center cursor-pointer"
                        aria-label={`Remove ${photo.name}`}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                      {idx === 0 ? (
                        <div className="absolute inset-x-0 bottom-0 bg-[#F5EFE6]/90 px-2 py-1 text-[10px] font-semibold text-[#B85312] flex items-center gap-1">
                          <Star className="w-3 h-3 fill-[#B85312] text-[#B85312]" />
                          <span>Cover</span>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleSetCoverPhoto(photo.id)}
                          className="absolute inset-x-0 bottom-0 bg-[#F5EFE6]/90 hover:bg-[#F5EFE6] px-2 py-1 text-[10px] font-medium text-[#231108] text-left cursor-pointer"
                        >
                          Set as cover
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )
            )}

            {showUrlFallback && (
              <input
                type="url"
                value={imageUrlInput}
                onChange={(e) => {
                  setImageUrlInput(e.target.value);
                  setPhotosModified(true);
                }}
                placeholder="https://example.com/product-photo.jpg"
                className="w-full px-3 py-2 text-xs text-[#231108] placeholder:text-[#8E7664] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl focus:outline-none focus:border-[#B85312]"
              />
            )}
          </div>

          {/* Item Specifications */}
          <div className="pt-2 border-t border-[#DFD3C3] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-[#231108] flex items-center gap-1.5">
                <ListChecks className="w-3.5 h-3.5 text-[#B85312]" />
                <span>
                  Item Specifications ({specs.length}/{MAX_PRODUCT_SPECS})
                </span>
              </p>
              <button
                type="button"
                onClick={() => handleAddSpec()}
                className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[34px] bg-[#F5EFE6] border border-[#D4C5B2] hover:border-[#B85312] text-xs font-medium text-[#231108] rounded-lg whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-[#B85312]" />
                <span>Add Spec</span>
              </button>
            </div>

            {specs.length < MAX_PRODUCT_SPECS && (
              <div className="flex flex-wrap gap-1.5">
                {QUICK_SPEC_PRESETS.filter(
                  (preset) =>
                    !specs.some((s) => s.label.trim().toLowerCase() === preset.toLowerCase())
                ).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => handleAddSpec(preset)}
                    className="px-2.5 py-1 text-[11px] bg-[#F5EFE6] border border-[#DFD3C3] hover:border-[#B85312] text-[#624B3B] hover:text-[#231108] rounded-lg cursor-pointer"
                  >
                    + {preset}
                  </button>
                ))}
              </div>
            )}

            {specError && <p className="text-xs text-[#196432]">{specError}</p>}

            {specs.length > 0 && (
              <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
                {specs.map((spec, idx) => (
                  <div
                    key={spec.id}
                    className="grid grid-cols-1 sm:grid-cols-12 gap-2 p-2.5 bg-[#F5EFE6] border border-[#DFD3C3] rounded-xl items-center"
                  >
                    <input
                      type="text"
                      maxLength={60}
                      value={spec.label}
                      onChange={(e) => handleUpdateSpec(spec.id, { label: e.target.value })}
                      placeholder={`Spec #${idx + 1} (e.g. Material)`}
                      className="sm:col-span-5 px-2.5 py-2 text-xs text-[#231108] placeholder:text-[#8E7664] bg-[#FFFDF9] border border-[#D4C5B2] rounded-lg"
                    />
                    <div className="sm:col-span-7 flex items-center gap-2">
                      <input
                        type="text"
                        maxLength={180}
                        value={spec.value}
                        onChange={(e) => handleUpdateSpec(spec.id, { value: e.target.value })}
                        placeholder="Value"
                        className="flex-1 min-w-0 px-2.5 py-2 text-xs text-[#231108] placeholder:text-[#8E7664] bg-[#FFFDF9] border border-[#D4C5B2] rounded-lg"
                      />
                      <button
                        type="button"
                        onClick={() => handleRemoveSpec(spec.id)}
                        className="p-2 min-h-[34px] min-w-[34px] flex items-center justify-center text-[#624B3B] hover:text-[#A0460E] cursor-pointer"
                        aria-label={`Remove specification ${idx + 1}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs text-[#624B3B] mb-1">Description</label>
            <textarea
              rows={3}
              required
              maxLength={1500}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3 py-2.5 text-sm text-[#231108] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl focus:outline-none focus:border-[#B85312]"
            />
          </div>

          <div>
            <label className="block text-xs text-[#624B3B] mb-1">Tags (comma-separated)</label>
            <input
              type="text"
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              className="w-full px-3 py-2.5 text-sm text-[#231108] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl"
            />
          </div>

          <div className="pt-3 border-t border-[#DFD3C3] flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-5 py-2.5 min-h-[44px] bg-[#F5EFE6] border border-[#D4C5B2] text-[#231108] text-sm font-medium rounded-xl hover:border-[#C8B69F] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || processingPhotos}
              className="px-6 py-2.5 min-h-[44px] bg-[#B85312] text-white text-sm font-semibold rounded-xl hover:bg-[#A0460E] disabled:opacity-50 cursor-pointer"
            >
              {saving ? saveStatus || 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
