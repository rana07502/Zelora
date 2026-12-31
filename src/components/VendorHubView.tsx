import React, { useEffect, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ImagePlus,
  Layers,
  Link2,
  ListChecks,
  PackagePlus,
  Pencil,
  Plus,
  Star,
  Store,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { formatMoneyFromUsdCents, GLOBAL_DESTINATIONS } from '../lib/currency';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  MAX_PRODUCT_PHOTOS,
  MAX_PRODUCT_VARIATIONS,
  optimizeImageFile,
  uploadProductPhoto,
  validateImageFile,
} from '../lib/imageUpload';
import type {
  CurrencyCode,
  OrderRecord,
  OrderStatus,
  Product,
  ProductCategory,
  ProductSpec,
  ProductVariation,
} from '../types/marketplace';
import { EditProductModal } from './EditProductModal';
import { useMarketplaceAuth } from './FirebaseProvider';
import { PayoutSettingsPanel } from './PayoutSettingsPanel';
import { ProductVisual } from './ProductVisual';

const CATEGORIES: ProductCategory[] = [
  'Lighting',
  'Audio',
  'Horology',
  'Ceramics',
  'Travel Carry',
  'Home Objects',
];

const NEXT_STATUS_MAP: Partial<Record<OrderStatus, { next: OrderStatus; label: string; note: string }>> = {
  order_placed: {
    next: 'dispatched',
    label: 'Mark Dispatched',
    note: 'Packed and handed over to international courier at origin hub.',
  },
  dispatched: {
    next: 'export_customs',
    label: 'Clear Export Customs',
    note: 'Cleared export customs inspection at origin airport.',
  },
  export_customs: {
    next: 'in_transit',
    label: 'Mark In Transit',
    note: 'Departed on international air cargo route.',
  },
  in_transit: {
    next: 'import_customs',
    label: 'Arrive Import Customs',
    note: 'Arrived at destination country customs facility.',
  },
  import_customs: {
    next: 'out_for_delivery',
    label: 'Out for Delivery',
    note: 'Cleared import duties and loaded onto local delivery vehicle.',
  },
  out_for_delivery: {
    next: 'delivered',
    label: 'Confirm Delivered',
    note: 'Delivered to recipient address.',
  },
};

interface VendorHubViewProps {
  currency: CurrencyCode;
  onBackToShop?: () => void;
}

interface StagedPhoto {
  id: string;
  file: File;
  previewUrl: string;
  name: string;
}

interface StagedVariation {
  id: string;
  label: string;
  priceUsd: string;
  stock: string;
  photoFile: File | null;
  photoPreviewUrl: string;
  imageUrlInput: string;
  showUrlInput: boolean;
}

interface StagedSpec {
  id: string;
  label: string;
  value: string;
}

const MAX_PRODUCT_SPECS = 20;
const QUICK_SPEC_PRESETS = ['Material', 'Dimensions', 'Weight', 'Power / Voltage', 'Finish', 'Warranty'];

function normalizeSpecs(
  rows: StagedSpec[]
): { specs: ProductSpec[]; error: string | null } {
  const specs: ProductSpec[] = [];
  for (let i = 0; i < rows.length; i += 1) {
    const label = rows[i].label.trim();
    const value = rows[i].value.trim();
    if (!label && !value) continue;
    if (!label || !value) {
      return {
        specs: [],
        error: `Specification #${i + 1} needs both a spec name and a value.`,
      };
    }
    specs.push({
      label: label.slice(0, 60),
      value: value.slice(0, 180),
    });
  }
  return {
    specs: specs.slice(0, MAX_PRODUCT_SPECS),
    error: null,
  };
}

export function VendorHubView({ currency, onBackToShop }: VendorHubViewProps) {
  const {
    authReady,
    firebaseUser,
    isAdmin,
    vendorProfile,
    products,
    signInWithGoogle,
    refreshProducts,
  } = useMarketplaceAuth();

  // New product listing state
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<ProductCategory>('Home Objects');
  const [priceUsd, setPriceUsd] = useState('145');
  const [prodOriginCountry, setProdOriginCountry] = useState('United Kingdom');
  const [prodOriginCity, setProdOriginCity] = useState('');
  const [weightKg, setWeightKg] = useState('1.2');
  const [stock, setStock] = useState('15');
  const [visualVariant, setVisualVariant] = useState('atelier-object');
  const [imageUrl, setImageUrl] = useState('');
  const [showUrlFallback, setShowUrlFallback] = useState(false);
  const [stagedPhotos, setStagedPhotos] = useState<StagedPhoto[]>([]);
  const [stagedVariations, setStagedVariations] = useState<StagedVariation[]>([]);
  const [stagedSpecs, setStagedSpecs] = useState<StagedSpec[]>([]);
  const [processingPhotos, setProcessingPhotos] = useState(false);
  const [isDraggingPhotos, setIsDraggingPhotos] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [variationError, setVariationError] = useState<string | null>(null);
  const [specError, setSpecError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [description, setDescription] = useState('');
  const [tagsText, setTagsText] = useState('craft, design');
  const [listingBusy, setListingBusy] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [hubMessage, setHubMessage] = useState<string | null>(null);

  // Existing listing variation manager state
  const [editingVariationsProductId, setEditingVariationsProductId] = useState<string | null>(null);
  const [existingVariations, setExistingVariations] = useState<ProductVariation[]>([]);
  const [loadingVariations, setLoadingVariations] = useState(false);
  const [newVarLabel, setNewVarLabel] = useState('');
  const [newVarPriceUsd, setNewVarPriceUsd] = useState('145');
  const [newVarStock, setNewVarStock] = useState('10');
  const [newVarPhotoFile, setNewVarPhotoFile] = useState<File | null>(null);
  const [newVarPhotoPreview, setNewVarPhotoPreview] = useState('');
  const [savingNewVariation, setSavingNewVariation] = useState(false);
  const [existingVariationError, setExistingVariationError] = useState<string | null>(null);

  // Existing listing specifications editor state
  const [editingSpecsProductId, setEditingSpecsProductId] = useState<string | null>(null);
  const [draftSpecs, setDraftSpecs] = useState<StagedSpec[]>([]);
  const [savingSpecs, setSavingSpecs] = useState(false);
  const [existingSpecError, setExistingSpecError] = useState<string | null>(null);

  // Full listing edit modal + existing variation inline editing
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [adminCatalog, setAdminCatalog] = useState<Product[] | null>(null);
  const [editingVarId, setEditingVarId] = useState<string | null>(null);
  const [editVarLabel, setEditVarLabel] = useState('');
  const [editVarPriceUsd, setEditVarPriceUsd] = useState('');
  const [editVarStock, setEditVarStock] = useState('');
  const [editVarPhotoFile, setEditVarPhotoFile] = useState<File | null>(null);
  const [editVarPhotoPreview, setEditVarPhotoPreview] = useState('');
  const [savingEditVar, setSavingEditVar] = useState(false);

  // Vendor orders
  const [vendorOrders, setVendorOrders] = useState<OrderRecord[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(false);

  const canListProducts = isAdmin;

  const refreshAdminCatalog = async () => {
    try {
      const q = query(collection(db, 'products'), orderBy('createdAt', 'desc'), limit(50));
      const snap = await getDocs(q);
      setAdminCatalog(
        snap.docs.map((d) => ({
          ...(d.data() as Omit<Product, 'id'>),
          id: d.id,
          persistedInFirestore: true,
        }))
      );
    } catch (error) {
      console.warn('Could not load admin catalog:', error);
    }
  };

  const syncAllCatalogs = async () => {
    await Promise.all([refreshProducts(), refreshAdminCatalog()]);
  };

  useEffect(() => {
    if (!authReady || !firebaseUser || !isAdmin) {
      setVendorOrders([]);
      setAdminCatalog(null);
      return;
    }
    let active = true;
    const loadAdminData = async () => {
      setLoadingOrders(true);
      try {
        const [ordersSnap, productsSnap] = await Promise.all([
          getDocs(query(collection(db, 'orders'), orderBy('createdAt', 'desc'), limit(25))),
          getDocs(query(collection(db, 'products'), orderBy('createdAt', 'desc'), limit(50))),
        ]);
        if (!active) return;
        const rows = ordersSnap.docs.map((d) => ({
          ...(d.data() as Omit<OrderRecord, 'id'>),
          id: d.id,
        }));
        rows.sort((a, b) => {
          const sa = a.createdAt && typeof a.createdAt === 'object' && 'seconds' in a.createdAt ? Number((a.createdAt as { seconds: number }).seconds) : 0;
          const sb = b.createdAt && typeof b.createdAt === 'object' && 'seconds' in b.createdAt ? Number((b.createdAt as { seconds: number }).seconds) : 0;
          return sb - sa;
        });
        setVendorOrders(rows);
        setAdminCatalog(
          productsSnap.docs.map((d) => ({
            ...(d.data() as Omit<Product, 'id'>),
            id: d.id,
            persistedInFirestore: true,
          }))
        );
      } catch (error) {
        handleFirestoreError(error, OperationType.LIST, 'orders');
      } finally {
        if (active) setLoadingOrders(false);
      }
    };
    void loadAdminData();
    return () => {
      active = false;
    };
  }, [authReady, firebaseUser, isAdmin]);

  const handlePhotoFiles = async (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;

    setPhotoError(null);
    const remainingSlots = MAX_PRODUCT_PHOTOS - stagedPhotos.length;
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
      const processed: StagedPhoto[] = [];
      for (const file of candidates) {
        const invalid = validateImageFile(file);
        if (invalid) {
          setPhotoError(invalid);
          continue;
        }
        const { dataUrl } = await optimizeImageFile(file);
        processed.push({
          id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
          file,
          previewUrl: dataUrl,
          name: file.name,
        });
      }
      if (processed.length > 0) {
        setStagedPhotos((prev) => [...prev, ...processed].slice(0, MAX_PRODUCT_PHOTOS));
      }
    } catch (error) {
      setPhotoError(error instanceof Error ? error.message : 'Unable to process selected photo.');
    } finally {
      setProcessingPhotos(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleSetCoverPhoto = (photoId: string) => {
    setStagedPhotos((prev) => {
      const target = prev.find((p) => p.id === photoId);
      if (!target) return prev;
      return [target, ...prev.filter((p) => p.id !== photoId)];
    });
  };

  const handleRemoveStagedPhoto = (photoId: string) => {
    setStagedPhotos((prev) => prev.filter((p) => p.id !== photoId));
    setPhotoError(null);
  };

  const handleAddStagedVariation = () => {
    setVariationError(null);
    if (stagedVariations.length >= MAX_PRODUCT_VARIATIONS) {
      setVariationError(`Maximum ${MAX_PRODUCT_VARIATIONS} variations per listing.`);
      return;
    }
    setStagedVariations((prev) => [
      ...prev,
      {
        id: `v-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        label: '',
        priceUsd: priceUsd || '145',
        stock: stock || '10',
        photoFile: null,
        photoPreviewUrl: '',
        imageUrlInput: '',
        showUrlInput: false,
      },
    ]);
  };

  const handleUpdateStagedVariation = (
    variationId: string,
    patch: Partial<StagedVariation>
  ) => {
    setStagedVariations((prev) =>
      prev.map((v) => (v.id === variationId ? { ...v, ...patch } : v))
    );
  };

  const handleRemoveStagedVariation = (variationId: string) => {
    setStagedVariations((prev) => prev.filter((v) => v.id !== variationId));
    setVariationError(null);
  };

  const handleStagedVariationPhoto = async (variationId: string, file: File) => {
    setVariationError(null);
    const invalid = validateImageFile(file);
    if (invalid) {
      setVariationError(invalid);
      return;
    }
    setProcessingPhotos(true);
    try {
      const { dataUrl } = await optimizeImageFile(file);
      handleUpdateStagedVariation(variationId, {
        photoFile: file,
        photoPreviewUrl: dataUrl,
      });
    } catch (error) {
      setVariationError(
        error instanceof Error ? error.message : 'Unable to process variation photo.'
      );
    } finally {
      setProcessingPhotos(false);
    }
  };

  const handleAddStagedSpec = (presetLabel = '') => {
    setSpecError(null);
    if (stagedSpecs.length >= MAX_PRODUCT_SPECS) {
      setSpecError(`Maximum ${MAX_PRODUCT_SPECS} specifications per listing.`);
      return;
    }
    setStagedSpecs((prev) => [
      ...prev,
      {
        id: `spec-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        label: presetLabel,
        value: '',
      },
    ]);
  };

  const handleUpdateStagedSpec = (specId: string, patch: Partial<Pick<StagedSpec, 'label' | 'value'>>) => {
    setSpecError(null);
    setStagedSpecs((prev) => prev.map((s) => (s.id === specId ? { ...s, ...patch } : s)));
  };

  const handleRemoveStagedSpec = (specId: string) => {
    setSpecError(null);
    setStagedSpecs((prev) => prev.filter((s) => s.id !== specId));
  };

  const handleCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !canListProducts) {
      setPublishError('Please sign in with the store owner account to publish listings.');
      return;
    }

    setPublishError(null);
    setHubMessage(null);
    setPhotoError(null);
    setVariationError(null);
    setSpecError(null);

    const trimmedTitle = title.trim();
    const trimmedDescription = description.trim();
    const trimmedCountry = prodOriginCountry.trim();
    const rawCity = prodOriginCity.trim() || vendorProfile?.originCity?.trim() || 'London';
    const priceCents = Math.round(parseFloat(priceUsd) * 100);
    const weightVal = parseFloat(weightKg);
    const stockInt = parseInt(stock, 10);

    if (trimmedTitle.length < 2 || trimmedTitle.length > 120) {
      setPublishError('Product Title must be between 2 and 120 characters.');
      return;
    }
    if (trimmedDescription.length < 10 || trimmedDescription.length > 1500) {
      setPublishError(
        `Description must be at least 10 characters (currently ${trimmedDescription.length}).`
      );
      return;
    }
    if (!Number.isFinite(priceCents) || priceCents < 100 || priceCents > 50000000) {
      setPublishError('Base Price (USD) must be between $1.00 and $500,000.00.');
      return;
    }
    if (trimmedCountry.length < 2 || trimmedCountry.length > 80) {
      setPublishError('Please select a valid Origin Country.');
      return;
    }
    if (rawCity.length < 2 || rawCity.length > 80) {
      setPublishError('Origin City must be between 2 and 80 characters.');
      return;
    }
    if (!Number.isFinite(weightVal) || weightVal <= 0 || weightVal > 500) {
      setPublishError('Weight (kg) must be greater than 0 and at most 500 kg.');
      return;
    }
    if (!Number.isInteger(stockInt) || stockInt < 0 || stockInt > 100000) {
      setPublishError('Initial Stock must be a whole number between 0 and 100,000.');
      return;
    }

    const trimmedUrl = imageUrl.trim();
    if (
      stagedPhotos.length === 0 &&
      trimmedUrl &&
      (trimmedUrl.length > 180000 ||
        !/^(https?:\/\/|\/|data:image\/(jpeg|jpg|png|webp);base64,).+$/.test(trimmedUrl))
    ) {
      const msg =
        trimmedUrl.length > 180000
          ? 'Pasted image URL is too long. Please upload a photo file instead.'
          : 'Please enter a valid image link starting with https:// or upload a photo file.';
      setPhotoError(msg);
      setPublishError(msg);
      return;
    }

    // Validate variations if added
    for (let i = 0; i < stagedVariations.length; i += 1) {
      const v = stagedVariations[i];
      const vPriceCents = Math.round(parseFloat(v.priceUsd) * 100);
      const vStock = parseInt(v.stock, 10);
      if (v.label.trim().length < 1 || v.label.trim().length > 60) {
        const msg = `Variation #${i + 1} needs a name (e.g. Matte Brass, Blue - Large).`;
        setVariationError(msg);
        setPublishError(msg);
        return;
      }
      if (!Number.isFinite(vPriceCents) || vPriceCents < 100 || vPriceCents > 50000000) {
        const msg = `Variation "${v.label.trim()}" needs a USD price between $1.00 and $500,000.00.`;
        setVariationError(msg);
        setPublishError(msg);
        return;
      }
      if (!Number.isInteger(vStock) || vStock < 0 || vStock > 100000) {
        const msg = `Variation "${v.label.trim()}" needs a stock count between 0 and 100,000.`;
        setVariationError(msg);
        setPublishError(msg);
        return;
      }
      const vUrl = v.imageUrlInput.trim();
      if (
        !v.photoFile &&
        vUrl &&
        (vUrl.length > 180000 ||
          !/^(https?:\/\/|\/|data:image\/(jpeg|jpg|png|webp);base64,).+$/.test(vUrl))
      ) {
        const msg = `Variation "${v.label.trim()}" has an invalid image URL.`;
        setVariationError(msg);
        setPublishError(msg);
        return;
      }
    }

    const { specs: resolvedSpecs, error: specValidationError } = normalizeSpecs(stagedSpecs);
    if (specValidationError) {
      setSpecError(specValidationError);
      setPublishError(specValidationError);
      return;
    }

    setListingBusy(true);
    const productId = `prod-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const tags = tagsText
      .split(',')
      .map((t) => t.trim().toLowerCase().slice(0, 40))
      .filter(Boolean)
      .slice(0, 6);
    if (tags.length === 0) tags.push(category.toLowerCase());

    const rawVendorName = (
      vendorProfile?.storeName ||
      firebaseUser.displayName ||
      'Meridian Curator Studio'
    ).trim();
    const activeVendorName =
      rawVendorName.length >= 2 ? rawVendorName.slice(0, 80) : 'Meridian Curator Studio';

    try {
      const uploadedUrls: string[] = [];
      for (let i = 0; i < stagedPhotos.length; i += 1) {
        setUploadStatus(`Uploading product photo ${i + 1} of ${stagedPhotos.length}...`);
        const url = await uploadProductPhoto({
          file: stagedPhotos[i].file,
          userId: firebaseUser.uid,
          productId,
          index: i,
        });
        uploadedUrls.push(url);
      }

      const resolvedVariations: {
        id: string;
        label: string;
        priceUsdCents: number;
        stock: number;
        imageUrl: string;
        order: number;
      }[] = [];

      for (let i = 0; i < stagedVariations.length; i += 1) {
        const v = stagedVariations[i];
        let varImageUrl = v.imageUrlInput.trim().slice(0, 180000);
        if (v.photoFile) {
          setUploadStatus(
            `Uploading variation "${v.label.trim()}" photo (${i + 1}/${stagedVariations.length})...`
          );
          varImageUrl = await uploadProductPhoto({
            file: v.photoFile,
            userId: firebaseUser.uid,
            productId,
            index: `var-${i + 1}`,
          });
        }
        resolvedVariations.push({
          id: `var-${i + 1}-${Date.now().toString(36).slice(-4)}`,
          label: v.label.trim().slice(0, 60),
          priceUsdCents: Math.round(parseFloat(v.priceUsd) * 100),
          stock: parseInt(v.stock, 10),
          imageUrl: varImageUrl,
          order: i,
        });
      }

      const firstVariationPhoto = resolvedVariations.find((v) => v.imageUrl)?.imageUrl || '';
      const coverImageUrl =
        uploadedUrls[0] || trimmedUrl.slice(0, 180000) || firstVariationPhoto;
      const totalStock = Math.min(
        100000,
        resolvedVariations.length > 0
          ? resolvedVariations.reduce((sum, v) => sum + v.stock, 0)
          : stockInt
      );
      const lowestVariationPriceCents =
        resolvedVariations.length > 0
          ? Math.min(...resolvedVariations.map((v) => v.priceUsdCents))
          : priceCents;

      setUploadStatus('Publishing item...');

      const baseBatch = writeBatch(db);
      const productPayload: Record<string, unknown> = {
        vendorId: firebaseUser.uid,
        vendorName: activeVendorName,
        title: trimmedTitle.slice(0, 120),
        category,
        description: trimmedDescription.slice(0, 1500),
        priceUsdCents: lowestVariationPriceCents,
        originCountry: trimmedCountry.slice(0, 80),
        originCity: rawCity.slice(0, 80),
        shippingWeightKg: weightVal,
        stock: totalStock,
        imageUrl: coverImageUrl,
        visualVariant,
        tags,
        ratingAvg: 5,
        reviewCount: 0,
        featured: false,
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      if (resolvedVariations.length > 0) {
        productPayload.variationCount = resolvedVariations.length;
        productPayload.variationLabels = resolvedVariations.map((v) => v.label);
      }
      if (resolvedSpecs.length > 0) {
        productPayload.specs = resolvedSpecs;
      }

      baseBatch.set(doc(db, 'products', productId), productPayload);

      uploadedUrls.forEach((url, idx) => {
        const photoId = `photo-${idx + 1}`;
        baseBatch.set(doc(db, 'products', productId, 'photos', photoId), {
          productId,
          ownerId: firebaseUser.uid,
          url,
          order: idx,
          createdAt: serverTimestamp(),
        });
      });

      await baseBatch.commit();

      // Commit variations in chunks of 5 to stay comfortably within Firestore batch size limits even with 25 photos
      for (let start = 0; start < resolvedVariations.length; start += 5) {
        const chunk = resolvedVariations.slice(start, start + 5);
        const varBatch = writeBatch(db);
        chunk.forEach((v) => {
          varBatch.set(doc(db, 'products', productId, 'variations', v.id), {
            productId,
            ownerId: firebaseUser.uid,
            label: v.label,
            priceUsdCents: v.priceUsdCents,
            stock: v.stock,
            imageUrl: v.imageUrl,
            order: v.order,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        });
        await varBatch.commit();
      }

      setTitle('');
      setDescription('');
      setImageUrl('');
      setStagedPhotos([]);
      setStagedVariations([]);
      setStagedSpecs([]);
      setShowUrlFallback(false);
      setHubMessage(
        resolvedVariations.length > 0
          ? `Product published with ${resolvedVariations.length} ${
              resolvedVariations.length === 1 ? 'variation' : 'variations'
            }.`
          : uploadedUrls.length > 0
            ? `Product published with ${uploadedUrls.length} ${uploadedUrls.length === 1 ? 'photo' : 'photos'}.`
            : 'Product published to the global marketplace.'
      );
      await syncAllCatalogs();
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.CREATE, `products/${productId}`);
      } catch {
        // Structured context logged
      }
      const rawMsg = error instanceof Error ? error.message : 'Unable to publish item right now.';
      if (rawMsg.toLowerCase().includes('permission') || rawMsg.toLowerCase().includes('insufficient')) {
        setPublishError(
          'Publishing was rejected by Firestore security rules. Verify you are signed in with your verified owner Gmail and all required fields meet validation limits.'
        );
      } else {
        setPublishError(rawMsg);
      }
    } finally {
      setListingBusy(false);
      setUploadStatus(null);
    }
  };

  const loadProductVariations = async (product: Product) => {
    setExistingVariationError(null);
    setLoadingVariations(true);
    setNewVarPriceUsd((product.priceUsdCents / 100).toFixed(2).replace(/\.00$/, ''));
    setNewVarStock('10');
    setNewVarLabel('');
    setNewVarPhotoFile(null);
    setNewVarPhotoPreview('');
    try {
      const q = query(
        collection(db, `products/${product.id}/variations`),
        orderBy('order', 'asc'),
        limit(MAX_PRODUCT_VARIATIONS)
      );
      const snap = await getDocs(q);
      setExistingVariations(
        snap.docs.map((d) => ({
          ...(d.data() as Omit<ProductVariation, 'id'>),
          id: d.id,
        }))
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, `products/${product.id}/variations`);
    } finally {
      setLoadingVariations(false);
    }
  };

  const toggleManageVariations = (product: Product) => {
    if (editingVariationsProductId === product.id) {
      setEditingVariationsProductId(null);
      setExistingVariations([]);
      return;
    }
    setEditingSpecsProductId(null);
    setEditingVariationsProductId(product.id);
    void loadProductVariations(product);
  };

  const toggleManageSpecs = (product: Product) => {
    setExistingSpecError(null);
    if (editingSpecsProductId === product.id) {
      setEditingSpecsProductId(null);
      setDraftSpecs([]);
      return;
    }
    setEditingVariationsProductId(null);
    setEditingSpecsProductId(product.id);
    setDraftSpecs(
      (product.specs || []).map((s, idx) => ({
        id: `edit-spec-${idx}-${Date.now().toString(36)}`,
        label: s.label,
        value: s.value,
      }))
    );
  };

  const handleAddDraftSpec = (presetLabel = '') => {
    setExistingSpecError(null);
    if (draftSpecs.length >= MAX_PRODUCT_SPECS) {
      setExistingSpecError(`Maximum ${MAX_PRODUCT_SPECS} specifications per listing.`);
      return;
    }
    setDraftSpecs((prev) => [
      ...prev,
      {
        id: `edit-spec-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        label: presetLabel,
        value: '',
      },
    ]);
  };

  const handleUpdateDraftSpec = (specId: string, patch: Partial<Pick<StagedSpec, 'label' | 'value'>>) => {
    setExistingSpecError(null);
    setDraftSpecs((prev) => prev.map((s) => (s.id === specId ? { ...s, ...patch } : s)));
  };

  const handleRemoveDraftSpec = (specId: string) => {
    setExistingSpecError(null);
    setDraftSpecs((prev) => prev.filter((s) => s.id !== specId));
  };

  const handleSaveExistingSpecs = async (product: Product) => {
    if (!firebaseUser || !isAdmin) return;
    const { specs: nextSpecs, error } = normalizeSpecs(draftSpecs);
    if (error) {
      setExistingSpecError(error);
      return;
    }
    setSavingSpecs(true);
    setExistingSpecError(null);
    try {
      await updateDoc(doc(db, 'products', product.id), {
        specs: nextSpecs,
        updatedAt: serverTimestamp(),
      });
      await syncAllCatalogs();
      setEditingSpecsProductId(null);
      setHubMessage(
        nextSpecs.length > 0
          ? `Updated ${nextSpecs.length} ${nextSpecs.length === 1 ? 'specification' : 'specifications'} for ${product.title}.`
          : `Cleared specifications for ${product.title}.`
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `products/${product.id}`);
    } finally {
      setSavingSpecs(false);
    }
  };

  const handleStartEditVariation = (variation: ProductVariation) => {
    setExistingVariationError(null);
    setEditingVarId(variation.id);
    setEditVarLabel(variation.label);
    setEditVarPriceUsd((variation.priceUsdCents / 100).toFixed(2).replace(/\.00$/, ''));
    setEditVarStock(String(variation.stock));
    setEditVarPhotoFile(null);
    setEditVarPhotoPreview(variation.imageUrl || '');
  };

  const handleEditVarPhotoSelect = async (file: File) => {
    setExistingVariationError(null);
    const invalid = validateImageFile(file);
    if (invalid) {
      setExistingVariationError(invalid);
      return;
    }
    try {
      const { dataUrl } = await optimizeImageFile(file);
      setEditVarPhotoFile(file);
      setEditVarPhotoPreview(dataUrl);
    } catch (error) {
      setExistingVariationError(
        error instanceof Error ? error.message : 'Unable to process variation photo.'
      );
    }
  };

  const handleSaveEditedVariation = async (product: Product, variation: ProductVariation) => {
    if (!firebaseUser || !isAdmin) return;
    setExistingVariationError(null);
    const label = editVarLabel.trim().slice(0, 60);
    const priceCents = Math.round(parseFloat(editVarPriceUsd) * 100);
    const varStock = parseInt(editVarStock, 10);

    if (!label) {
      setExistingVariationError('Variation name cannot be empty.');
      return;
    }
    if (!Number.isFinite(priceCents) || priceCents < 100) {
      setExistingVariationError('Enter a valid USD price ($1.00 or more).');
      return;
    }
    if (!Number.isInteger(varStock) || varStock < 0) {
      setExistingVariationError('Enter a valid stock count.');
      return;
    }

    setSavingEditVar(true);
    try {
      let nextImageUrl = variation.imageUrl || '';
      if (editVarPhotoFile) {
        nextImageUrl = await uploadProductPhoto({
          file: editVarPhotoFile,
          userId: firebaseUser.uid,
          productId: product.id,
          index: `${variation.id}-edit-${Date.now().toString(36).slice(-3)}`,
        });
      }

      const nextVariations = existingVariations.map((v) =>
        v.id === variation.id
          ? { ...v, label, priceUsdCents: priceCents, stock: varStock, imageUrl: nextImageUrl }
          : v
      );

      const batch = writeBatch(db);
      batch.update(doc(db, 'products', product.id, 'variations', variation.id), {
        label,
        priceUsdCents: priceCents,
        stock: varStock,
        imageUrl: nextImageUrl,
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'products', product.id), {
        variationCount: nextVariations.length,
        variationLabels: nextVariations.map((v) => v.label),
        stock: nextVariations.reduce((sum, v) => sum + v.stock, 0),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();

      setExistingVariations(nextVariations);
      setEditingVarId(null);
      setEditVarPhotoFile(null);
      await syncAllCatalogs();
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.UPDATE,
        `products/${product.id}/variations/${variation.id}`
      );
    } finally {
      setSavingEditVar(false);
    }
  };

  const handleExistingVarPhotoSelect = async (file: File) => {
    setExistingVariationError(null);
    const invalid = validateImageFile(file);
    if (invalid) {
      setExistingVariationError(invalid);
      return;
    }
    try {
      const { dataUrl } = await optimizeImageFile(file);
      setNewVarPhotoFile(file);
      setNewVarPhotoPreview(dataUrl);
    } catch (error) {
      setExistingVariationError(
        error instanceof Error ? error.message : 'Unable to process variation photo.'
      );
    }
  };

  const handleAddVariationToProduct = async (product: Product) => {
    if (!firebaseUser || !isAdmin) return;
    setExistingVariationError(null);

    if (existingVariations.length >= MAX_PRODUCT_VARIATIONS) {
      setExistingVariationError(`Maximum ${MAX_PRODUCT_VARIATIONS} variations per listing.`);
      return;
    }
    const label = newVarLabel.trim().slice(0, 60);
    const priceCents = Math.round(parseFloat(newVarPriceUsd) * 100);
    const varStock = parseInt(newVarStock, 10);

    if (!label) {
      setExistingVariationError('Enter a variation name (e.g. Matte Black, Size L).');
      return;
    }
    if (!Number.isFinite(priceCents) || priceCents < 100) {
      setExistingVariationError('Enter a valid USD price ($1.00 or more).');
      return;
    }
    if (!Number.isInteger(varStock) || varStock < 0) {
      setExistingVariationError('Enter a valid stock count.');
      return;
    }

    setSavingNewVariation(true);
    const variationId = `var-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    try {
      let uploadedVarUrl = '';
      if (newVarPhotoFile) {
        uploadedVarUrl = await uploadProductPhoto({
          file: newVarPhotoFile,
          userId: firebaseUser.uid,
          productId: product.id,
          index: variationId,
        });
      }

      const nextOrder = existingVariations.length;
      const nextVariations: ProductVariation[] = [
        ...existingVariations,
        {
          id: variationId,
          productId: product.id,
          ownerId: firebaseUser.uid,
          label,
          priceUsdCents: priceCents,
          stock: varStock,
          imageUrl: uploadedVarUrl,
          order: nextOrder,
        },
      ];

      const batch = writeBatch(db);
      batch.set(doc(db, 'products', product.id, 'variations', variationId), {
        productId: product.id,
        ownerId: firebaseUser.uid,
        label,
        priceUsdCents: priceCents,
        stock: varStock,
        imageUrl: uploadedVarUrl,
        order: nextOrder,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const productUpdate: Record<string, unknown> = {
        variationCount: nextVariations.length,
        variationLabels: nextVariations.map((v) => v.label),
        stock: nextVariations.reduce((sum, v) => sum + v.stock, 0),
        updatedAt: serverTimestamp(),
      };
      if (!product.imageUrl && uploadedVarUrl) {
        productUpdate.imageUrl = uploadedVarUrl;
      }
      batch.update(doc(db, 'products', product.id), productUpdate);

      await batch.commit();
      setExistingVariations(nextVariations);
      setNewVarLabel('');
      setNewVarPhotoFile(null);
      setNewVarPhotoPreview('');
      await syncAllCatalogs();
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `products/${product.id}/variations/${variationId}`);
    } finally {
      setSavingNewVariation(false);
    }
  };

  const handleDeleteExistingVariation = async (product: Product, variationId: string) => {
    if (!firebaseUser || !isAdmin) return;
    try {
      const remaining = existingVariations.filter((v) => v.id !== variationId);
      const batch = writeBatch(db);
      batch.delete(doc(db, 'products', product.id, 'variations', variationId));
      batch.update(doc(db, 'products', product.id), {
        variationCount: remaining.length,
        variationLabels: remaining.map((v) => v.label),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      setExistingVariations(remaining);
      if (editingVarId === variationId) setEditingVarId(null);
      await syncAllCatalogs();
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `products/${product.id}/variations/${variationId}`);
    }
  };

  const handleUpdateStock = async (productId: string, nextStock: number) => {
    const path = `products/${productId}`;
    try {
      await updateDoc(doc(db, 'products', productId), {
        stock: Math.max(0, nextStock),
        updatedAt: serverTimestamp(),
      });
      await syncAllCatalogs();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  };

  const handleDeleteProduct = async (productId: string) => {
    const path = `products/${productId}`;
    try {
      const [photosSnap, varsSnap] = await Promise.all([
        getDocs(query(collection(db, `products/${productId}/photos`), limit(10))),
        getDocs(query(collection(db, `products/${productId}/variations`), limit(MAX_PRODUCT_VARIATIONS))),
      ]);
      const batch = writeBatch(db);
      photosSnap.docs.forEach((photoDoc) => {
        batch.delete(photoDoc.ref);
      });
      varsSnap.docs.forEach((varDoc) => {
        batch.delete(varDoc.ref);
      });
      batch.delete(doc(db, 'products', productId));
      await batch.commit();
      if (editingVariationsProductId === productId) {
        setEditingVariationsProductId(null);
        setExistingVariations([]);
      }
      if (editingSpecsProductId === productId) {
        setEditingSpecsProductId(null);
        setDraftSpecs([]);
      }
      await syncAllCatalogs();
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  };

  const handleAdvanceShipment = async (order: OrderRecord) => {
    if (order.trackingNumber === 'PENDING') return;
    const transition = NEXT_STATUS_MAP[order.status];
    if (!transition) return;

    const batch = writeBatch(db);
    batch.update(doc(db, 'orders', order.id), {
      status: transition.next,
      updatedAt: serverTimestamp(),
    });

    const newEvent = {
      status: transition.next,
      location: `${order.shippingCity}, ${order.shippingCountry} Route`,
      note: transition.note,
      timestampIso: new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC',
    };

    try {
      const shipSnap = await getDocs(
        query(collection(db, 'shipments'), where('trackingNumber', '==', order.trackingNumber), limit(1))
      );
      if (!shipSnap.empty) {
        const existingEvents = (shipSnap.docs[0].data().events || []) as unknown[];
        batch.update(doc(db, 'shipments', order.trackingNumber), {
          status: transition.next,
          events: [...existingEvents, newEvent].slice(-15),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      setVendorOrders((prev) =>
        prev.map((o) => (o.id === order.id ? { ...o, status: transition.next } : o))
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `orders/${order.id}`);
    }
  };

  if (!firebaseUser) {
    return (
      <section className="max-w-3xl mx-auto px-5 sm:px-6 py-16">
        <div className="bg-[#FFFDF9] border border-[#DFD3C3] rounded-3xl p-8 md:p-10 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.55)]">
          <Store className="w-7 h-7 text-[#B85312]" />
          <h1 className="mt-4 text-3xl font-semibold text-[#231108]">Active Listings & Storefront</h1>
          <p className="mt-2 text-sm text-[#624B3B] leading-relaxed">
            Product listing and inventory management are restricted to the store administrator. Signed-in shoppers can browse the catalog, save international cards, and purchase items.
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void signInWithGoogle()}
              className="px-6 py-3 min-h-[44px] bg-[#B85312] text-white text-sm font-semibold rounded-xl hover:bg-[#A0460E] active:scale-[0.98] transition-all cursor-pointer"
            >
              Sign in as Store Owner
            </button>
            {onBackToShop && (
              <button
                type="button"
                onClick={onBackToShop}
                className="px-5 py-3 min-h-[44px] border border-[#D4C5B2] bg-[#F5EFE6] text-[#231108] text-sm font-medium rounded-xl hover:border-[#B85312] transition-colors cursor-pointer"
              >
                Browse Shop
              </button>
            )}
          </div>
        </div>
      </section>
    );
  }

  if (!isAdmin) {
    return (
      <section className="max-w-3xl mx-auto px-5 sm:px-6 py-16">
        <div className="bg-[#FFFDF9] border border-[#DFD3C3] rounded-3xl p-8 md:p-10 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.55)]">
          <Store className="w-7 h-7 text-[#B85312]" />
          <h1 className="mt-4 text-3xl font-semibold text-[#231108]">
            Customer Account — Purchasing Only
          </h1>
          <p className="mt-2 text-sm text-[#624B3B] leading-relaxed">
            Signed in as {firebaseUser.email}. Shopper accounts can browse the global catalog, purchase items in 10 currencies, track orders, and write reviews. Publishing or editing product listings is restricted to the store owner.
          </p>
          {onBackToShop && (
            <button
              type="button"
              onClick={onBackToShop}
              className="mt-6 px-6 py-3 min-h-[44px] bg-[#B85312] text-white text-sm font-semibold rounded-xl hover:bg-[#A0460E] active:scale-[0.98] transition-all cursor-pointer"
            >
              Back to Global Catalog
            </button>
          )}
        </div>
      </section>
    );
  }

  const myManagedProducts = adminCatalog ?? products.filter((p) => p.persistedInFirestore);

  return (
    <section className="max-w-6xl mx-auto px-5 sm:px-6 py-12 space-y-10">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-8 border-b border-[#DFD3C3]">
        <div>
          <p className="text-xs tracking-[0.14em] uppercase text-[#B85312]">
            Store Owner · Global Fulfillment Portal
          </p>
          <h1 className="mt-2 text-3xl md:text-4xl font-semibold text-[#231108]">
            {vendorProfile ? vendorProfile.storeName : 'Active Listings'}
          </h1>
          <p className="mt-1 text-sm text-[#624B3B]">
            Signed in as {firebaseUser.email} · Store Administrator
          </p>
        </div>
      </div>

      {hubMessage && (
        <div className="p-4 bg-[#FFFDF9] border border-[#B85312]/45 rounded-2xl text-sm text-[#231108] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-[#B85312] shrink-0" />
          <span>{hubMessage}</span>
        </div>
      )}

      <div className="space-y-10">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            {/* List New Product */}
            <form
              onSubmit={handleCreateProduct}
              className="lg:col-span-5 bg-[#FFFDF9] border border-[#DFD3C3] rounded-3xl p-6 space-y-4 h-fit shadow-[0_24px_60px_-15px_rgba(0,0,0,0.55)]"
            >
              <div className="flex items-center gap-2">
                <PackagePlus className="w-5 h-5 text-[#B85312]" />
                <h2 className="text-lg font-semibold text-[#231108]">List New Global Item</h2>
              </div>

              <div>
                <label className="block text-xs text-[#624B3B] mb-1">Product Title</label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Brass Precision Caliper"
                  className="w-full px-3 py-2.5 text-sm text-[#231108] placeholder:text-[#8E7664] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl focus:outline-none focus:border-[#B85312]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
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
                  <label className="block text-xs text-[#624B3B] mb-1">
                    Base Price (USD)
                  </label>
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

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#624B3B] mb-1">Origin Country</label>
                  <select
                    value={prodOriginCountry}
                    onChange={(e) => setProdOriginCountry(e.target.value)}
                    className="w-full px-3 py-2.5 text-sm text-[#231108] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl"
                  >
                    {GLOBAL_DESTINATIONS.map((d) => (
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
                    value={prodOriginCity}
                    onChange={(e) => setProdOriginCity(e.target.value)}
                    placeholder={vendorProfile?.originCity || 'London'}
                    className="w-full px-3 py-2.5 text-sm text-[#231108] placeholder:text-[#8E7664] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl"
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
                    value={weightKg}
                    onChange={(e) => setWeightKg(e.target.value)}
                    className="w-full px-3 py-2.5 text-sm font-mono-data text-[#231108] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#624B3B] mb-1">Initial Stock</label>
                  <input
                    type="number"
                    min="0"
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

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs text-[#624B3B]">
                    Product Photos ({stagedPhotos.length}/{MAX_PRODUCT_PHOTOS})
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowUrlFallback((prev) => !prev)}
                    className="inline-flex items-center gap-1 text-[11px] text-[#B85312] hover:text-[#231108] transition-colors cursor-pointer"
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
                    if (e.target.files) {
                      void handlePhotoFiles(e.target.files);
                    }
                  }}
                  className="hidden"
                  aria-label="Upload product photos"
                />

                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => fileInputRef.current?.click()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      fileInputRef.current?.click();
                    }
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDraggingPhotos(true);
                  }}
                  onDragLeave={() => setIsDraggingPhotos(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDraggingPhotos(false);
                    if (e.dataTransfer.files?.length) {
                      void handlePhotoFiles(e.dataTransfer.files);
                    }
                  }}
                  className={`p-4 rounded-2xl border border-dashed transition-colors cursor-pointer text-center ${
                    isDraggingPhotos
                      ? 'border-[#B85312] bg-[#B85312]/10'
                      : 'border-[#D4C5B2] bg-[#F5EFE6] hover:border-[#B85312]/70'
                  }`}
                >
                  <div className="flex flex-col items-center gap-1.5">
                    <div className="w-9 h-9 rounded-xl bg-[#FFFDF9] border border-[#DFD3C3] flex items-center justify-center text-[#B85312]">
                      {processingPhotos ? (
                        <Upload className="w-4 h-4 animate-pulse" />
                      ) : (
                        <ImagePlus className="w-4 h-4" />
                      )}
                    </div>
                    <p className="text-xs font-medium text-[#231108]">
                      {processingPhotos
                        ? 'Optimizing selected photos...'
                        : 'Click to upload or drag & drop product photos'}
                    </p>
                    <p className="text-[11px] text-[#7A6252]">
                      JPG, PNG, or WebP · Up to {MAX_PRODUCT_PHOTOS} angles · First photo is cover
                    </p>
                  </div>
                </div>

                {photoError && (
                  <p className="mt-2 text-xs text-[#B85312]">{photoError}</p>
                )}

                {stagedPhotos.length > 0 && (
                  <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {stagedPhotos.map((photo, idx) => (
                      <div
                        key={photo.id}
                        className={`relative aspect-square rounded-xl overflow-hidden bg-[#F5EFE6] border ${
                          idx === 0 ? 'border-[#B85312]' : 'border-[#D4C5B2]'
                        }`}
                      >
                        <img
                          src={photo.previewUrl}
                          alt={photo.name}
                          className="w-full h-full object-cover"
                        />
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRemoveStagedPhoto(photo.id);
                          }}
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
                            onClick={(e) => {
                              e.stopPropagation();
                              handleSetCoverPhoto(photo.id);
                            }}
                            className="absolute inset-x-0 bottom-0 bg-[#F5EFE6]/90 hover:bg-[#F5EFE6] px-2 py-1 text-[10px] font-medium text-[#231108] text-left transition-colors cursor-pointer"
                          >
                            Set as cover
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {showUrlFallback && (
                  <div className="mt-2.5">
                    <input
                      type="url"
                      value={imageUrl}
                      onChange={(e) => setImageUrl(e.target.value)}
                      placeholder="https://example.com/product-photo.jpg"
                      className="w-full px-3 py-2 text-xs text-[#231108] placeholder:text-[#8E7664] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl focus:outline-none focus:border-[#B85312]"
                    />
                  </div>
                )}
              </div>

              {/* Variations Builder (Color, Size, Material, Edition + Individual Photos) */}
              <div className="pt-2 border-t border-[#DFD3C3] space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-medium text-[#231108] flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5 text-[#B85312]" />
                      <span>
                        Variations ({stagedVariations.length}/{MAX_PRODUCT_VARIATIONS})
                      </span>
                    </p>
                    <p className="text-[11px] text-[#7A6252]">
                      Add colors, sizes, or editions with a dedicated photo for each option.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleAddStagedVariation}
                    className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[34px] bg-[#F5EFE6] border border-[#D4C5B2] hover:border-[#B85312] text-xs font-medium text-[#231108] rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 text-[#B85312]" />
                    <span>Add Variation</span>
                  </button>
                </div>

                {variationError && (
                  <p className="text-xs text-[#196432]">{variationError}</p>
                )}

                {stagedVariations.length > 0 && (
                  <div className="space-y-2.5 max-h-[380px] overflow-y-auto pr-1">
                    {stagedVariations.map((variation, idx) => (
                      <div
                        key={variation.id}
                        className="p-3 bg-[#F5EFE6] border border-[#D4C5B2] rounded-2xl space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-mono-data text-[#B85312]">
                            Variation #{idx + 1}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleRemoveStagedVariation(variation.id)}
                            className="p-1 text-[#624B3B] hover:text-[#A0460E] cursor-pointer"
                            aria-label={`Remove variation ${idx + 1}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <div className="sm:col-span-3">
                            <input
                              type="text"
                              required
                              maxLength={60}
                              value={variation.label}
                              onChange={(e) =>
                                handleUpdateStagedVariation(variation.id, {
                                  label: e.target.value,
                                })
                              }
                              placeholder="Option name (e.g. Matte Brass, Ocean Blue - L)"
                              className="w-full px-3 py-2 text-xs text-[#231108] placeholder:text-[#8E7664] bg-[#FFFDF9] border border-[#D4C5B2] rounded-xl focus:outline-none focus:border-[#B85312]"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-[#624B3B] mb-1">
                              Price (USD)
                            </label>
                            <input
                              type="number"
                              min="1"
                              step="0.01"
                              required
                              value={variation.priceUsd}
                              onChange={(e) =>
                                handleUpdateStagedVariation(variation.id, {
                                  priceUsd: e.target.value,
                                })
                              }
                              className="w-full px-2.5 py-1.5 text-xs font-mono-data text-[#231108] bg-[#FFFDF9] border border-[#D4C5B2] rounded-lg"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-[#624B3B] mb-1">Stock</label>
                            <input
                              type="number"
                              min="0"
                              required
                              value={variation.stock}
                              onChange={(e) =>
                                handleUpdateStagedVariation(variation.id, {
                                  stock: e.target.value,
                                })
                              }
                              className="w-full px-2.5 py-1.5 text-xs font-mono-data text-[#231108] bg-[#FFFDF9] border border-[#D4C5B2] rounded-lg"
                            />
                          </div>
                          <div className="flex items-end">
                            <label className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 min-h-[32px] bg-[#FFFDF9] border border-[#D4C5B2] hover:border-[#B85312] rounded-lg text-[11px] font-medium text-[#231108] cursor-pointer whitespace-nowrap">
                              <ImagePlus className="w-3.5 h-3.5 text-[#B85312]" />
                              <span>{variation.photoPreviewUrl ? 'Change Photo' : 'Upload Photo'}</span>
                              <input
                                type="file"
                                accept="image/jpeg,image/png,image/webp"
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  if (f) void handleStagedVariationPhoto(variation.id, f);
                                  e.target.value = '';
                                }}
                                className="hidden"
                              />
                            </label>
                          </div>
                        </div>

                        {variation.photoPreviewUrl ? (
                          <div className="flex items-center gap-3 pt-1">
                            <img
                              src={variation.photoPreviewUrl}
                              alt={variation.label || `Variation ${idx + 1}`}
                              className="w-14 h-12 rounded-lg object-cover border border-[#D4C5B2] shrink-0"
                            />
                            <div className="flex-1 min-w-0">
                              <p className="text-[11px] text-[#231108] truncate">
                                {variation.photoFile?.name || 'Variation photo ready'}
                              </p>
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateStagedVariation(variation.id, {
                                    photoFile: null,
                                    photoPreviewUrl: '',
                                  })
                                }
                                className="text-[11px] text-[#B85312] hover:underline cursor-pointer"
                              >
                                Remove photo
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                handleUpdateStagedVariation(variation.id, {
                                  showUrlInput: !variation.showUrlInput,
                                })
                              }
                              className="text-[11px] text-[#7A6252] hover:text-[#A0460E] cursor-pointer"
                            >
                              {variation.showUrlInput ? 'Hide photo URL' : 'Or paste photo URL'}
                            </button>
                          </div>
                        )}

                        {variation.showUrlInput && !variation.photoPreviewUrl && (
                          <input
                            type="url"
                            value={variation.imageUrlInput}
                            onChange={(e) =>
                              handleUpdateStagedVariation(variation.id, {
                                imageUrlInput: e.target.value,
                              })
                            }
                            placeholder="https://example.com/variation-photo.jpg"
                            className="w-full px-2.5 py-1.5 text-xs text-[#231108] placeholder:text-[#8E7664] bg-[#FFFDF9] border border-[#D4C5B2] rounded-lg"
                          />
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Item Specifications Builder */}
              <div className="pt-2 border-t border-[#DFD3C3] space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-medium text-[#231108] flex items-center gap-1.5">
                      <ListChecks className="w-3.5 h-3.5 text-[#B85312]" />
                      <span>
                        Item Specifications ({stagedSpecs.length}/{MAX_PRODUCT_SPECS})
                      </span>
                    </p>
                    <p className="text-[11px] text-[#7A6252]">
                      Optional technical details, materials, dimensions, or warranty.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleAddStagedSpec()}
                    className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[34px] bg-[#F5EFE6] border border-[#D4C5B2] hover:border-[#B85312] text-xs font-medium text-[#231108] rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 text-[#B85312]" />
                    <span>Add Spec</span>
                  </button>
                </div>

                {stagedSpecs.length < MAX_PRODUCT_SPECS && (
                  <div className="flex flex-wrap gap-1.5">
                    {QUICK_SPEC_PRESETS.filter(
                      (preset) =>
                        !stagedSpecs.some(
                          (s) => s.label.trim().toLowerCase() === preset.toLowerCase()
                        )
                    ).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => handleAddStagedSpec(preset)}
                        className="px-2.5 py-1 text-[11px] bg-[#F5EFE6] border border-[#DFD3C3] hover:border-[#B85312] text-[#624B3B] hover:text-[#231108] rounded-lg transition-colors cursor-pointer"
                      >
                        + {preset}
                      </button>
                    ))}
                  </div>
                )}

                {specError && (
                  <p className="text-xs text-[#196432]">{specError}</p>
                )}

                {stagedSpecs.length > 0 && (
                  <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1">
                    {stagedSpecs.map((spec, idx) => (
                      <div
                        key={spec.id}
                        className="grid grid-cols-1 sm:grid-cols-12 gap-2 p-2.5 bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl items-center"
                      >
                        <input
                          type="text"
                          maxLength={60}
                          value={spec.label}
                          onChange={(e) =>
                            handleUpdateStagedSpec(spec.id, { label: e.target.value })
                          }
                          placeholder={`Spec #${idx + 1} (e.g. Material)`}
                          className="sm:col-span-5 px-2.5 py-2 text-xs text-[#231108] placeholder:text-[#8E7664] bg-[#FFFDF9] border border-[#D4C5B2] rounded-lg focus:outline-none focus:border-[#B85312]"
                        />
                        <div className="sm:col-span-7 flex items-center gap-2">
                          <input
                            type="text"
                            maxLength={180}
                            value={spec.value}
                            onChange={(e) =>
                              handleUpdateStagedSpec(spec.id, { value: e.target.value })
                            }
                            placeholder="Value (e.g. Solid Brushed Brass)"
                            className="flex-1 min-w-0 px-2.5 py-2 text-xs text-[#231108] placeholder:text-[#8E7664] bg-[#FFFDF9] border border-[#D4C5B2] rounded-lg focus:outline-none focus:border-[#B85312]"
                          />
                          <button
                            type="button"
                            onClick={() => handleRemoveStagedSpec(spec.id)}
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
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs text-[#624B3B]">Description</label>
                  <span className="text-[11px] font-mono-data text-[#7A6252]">
                    {description.trim().length}/1500 (min 10)
                  </span>
                </div>
                <textarea
                  rows={3}
                  required
                  minLength={10}
                  maxLength={1500}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Materials, dimensions, electrical compatibility, craftsmanship..."
                  className="w-full px-3 py-2.5 text-sm text-[#231108] placeholder:text-[#8E7664] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl focus:outline-none focus:border-[#B85312]"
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

              {publishError && (
                <div className="p-3.5 bg-[#ECFDF5] border border-[#B85312]/60 rounded-xl text-xs text-[#196432]">
                  {publishError}
                </div>
              )}

              <button
                type="submit"
                disabled={listingBusy || processingPhotos}
                className="w-full py-3 px-4 min-h-[44px] bg-[#B85312] text-white text-sm font-semibold rounded-xl hover:bg-[#A0460E] active:scale-[0.98] disabled:opacity-50 transition-all cursor-pointer"
              >
                {listingBusy ? uploadStatus || 'Publishing...' : 'Publish to Global Storefront'}
              </button>
            </form>

            {/* Right Column: Inventory + Fulfillment */}
            <div className="lg:col-span-7 space-y-8">
              <div className="space-y-4">
                <h2 className="text-xl font-semibold text-[#231108]">
                  Your Listings ({myManagedProducts.length})
                </h2>
                {myManagedProducts.length === 0 ? (
                  <div className="p-6 bg-[#FFFDF9] border border-[#DFD3C3] rounded-2xl text-sm text-[#624B3B]">
                    No active listings owned by your studio yet. Add a product using the form on the left.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {myManagedProducts.map((item) => {
                      const isManagingVars = editingVariationsProductId === item.id;
                      const isManagingSpecs = editingSpecsProductId === item.id;
                      const specCount = item.specs?.length ?? 0;
                      return (
                        <div
                          key={item.id}
                          className="bg-[#FFFDF9] border border-[#DFD3C3] rounded-2xl p-4 space-y-4"
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                            <div className="flex items-center gap-3 flex-1 min-w-0">
                              <div className="w-16 h-14 bg-[#F5EFE6] border border-[#DFD3C3] rounded-xl shrink-0 overflow-hidden">
                                <ProductVisual
                                  imageUrl={item.imageUrl}
                                  visualVariant={item.visualVariant}
                                  title={item.title}
                                  category={item.category}
                                />
                              </div>
                              <div className="flex-1 min-w-0">
                                <p className="text-sm font-semibold text-[#231108] truncate">
                                  {item.title}
                                </p>
                                <p className="text-xs text-[#624B3B]">
                                  {item.category} · {item.originCity}, {item.originCountry} ·{' '}
                                  <span className="font-mono-data text-[#231108]">
                                    {formatMoneyFromUsdCents(item.priceUsdCents, currency)}
                                  </span>
                                  {(item.variationCount ?? 0) > 0 && (
                                    <>
                                      {' · '}
                                      <span className="text-[#B85312]">
                                        {item.variationCount}{' '}
                                        {item.variationCount === 1 ? 'variation' : 'variations'}
                                      </span>
                                    </>
                                  )}
                                  {specCount > 0 && (
                                    <>
                                      {' · '}
                                      <span className="text-[#624B3B]">
                                        {specCount} {specCount === 1 ? 'spec' : 'specs'}
                                      </span>
                                    </>
                                  )}
                                  {item.status === 'archived' && (
                                    <>
                                      {' · '}
                                      <span className="text-[#B85312]">Archived</span>
                                    </>
                                  )}
                                </p>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => setEditingProduct(item)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs border border-[#B85312]/60 bg-[#B85312]/10 text-[#B85312] rounded-lg hover:bg-[#B85312]/15 transition-colors whitespace-nowrap cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                                <span>Edit</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => toggleManageVariations(item)}
                                className={`inline-flex items-center gap-1 px-3 py-1.5 text-xs border rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                                  isManagingVars
                                    ? 'border-[#B85312] bg-[#B85312]/12 text-[#B85312]'
                                    : 'border-[#D4C5B2] bg-[#F5EFE6] text-[#231108] hover:border-[#B85312]'
                                }`}
                              >
                                <Layers className="w-3.5 h-3.5" />
                                <span>Variations</span>
                                {isManagingVars ? (
                                  <ChevronUp className="w-3.5 h-3.5" />
                                ) : (
                                  <ChevronDown className="w-3.5 h-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => toggleManageSpecs(item)}
                                className={`inline-flex items-center gap-1 px-3 py-1.5 text-xs border rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                                  isManagingSpecs
                                    ? 'border-[#B85312] bg-[#B85312]/12 text-[#B85312]'
                                    : 'border-[#D4C5B2] bg-[#F5EFE6] text-[#231108] hover:border-[#B85312]'
                                }`}
                              >
                                <ListChecks className="w-3.5 h-3.5" />
                                <span>Specs</span>
                                {isManagingSpecs ? (
                                  <ChevronUp className="w-3.5 h-3.5" />
                                ) : (
                                  <ChevronDown className="w-3.5 h-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleUpdateStock(item.id, item.stock + 5)}
                                className="px-3 py-1.5 text-xs border border-[#D4C5B2] bg-[#F5EFE6] text-[#231108] rounded-lg hover:border-[#B85312] tabular-nums cursor-pointer"
                              >
                                Stock: {item.stock} (+5)
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteProduct(item.id)}
                                className="p-1.5 text-[#624B3B] hover:text-[#A0460E] cursor-pointer"
                                aria-label={`Delete ${item.title}`}
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>

                          {isManagingVars && (
                            <div className="pt-4 border-t border-[#DFD3C3] space-y-4">
                              <div className="flex items-center justify-between">
                                <p className="text-xs font-semibold text-[#231108]">
                                  Variations for {item.title} ({existingVariations.length}/
                                  {MAX_PRODUCT_VARIATIONS})
                                </p>
                              </div>

                              {loadingVariations ? (
                                <p className="text-xs text-[#624B3B]">Loading variations...</p>
                              ) : existingVariations.length === 0 ? (
                                <p className="text-xs text-[#624B3B]">
                                  No variations added yet. Add an option below with its own price, stock, and photo.
                                </p>
                              ) : (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                  {existingVariations.map((v) => {
                                    const isEditingVar = editingVarId === v.id;
                                    if (isEditingVar) {
                                      return (
                                        <div
                                          key={v.id}
                                          className="sm:col-span-2 p-3 bg-[#F5EFE6] border border-[#B85312]/60 rounded-xl space-y-2.5"
                                        >
                                          <div className="flex items-center justify-between gap-2">
                                            <span className="text-xs font-medium text-[#B85312]">
                                              Editing Variation
                                            </span>
                                            <button
                                              type="button"
                                              onClick={() => setEditingVarId(null)}
                                              className="text-xs text-[#624B3B] hover:text-[#231108] cursor-pointer"
                                            >
                                              Cancel
                                            </button>
                                          </div>
                                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                            <input
                                              type="text"
                                              maxLength={60}
                                              value={editVarLabel}
                                              onChange={(e) => setEditVarLabel(e.target.value)}
                                              placeholder="Option name"
                                              className="px-2.5 py-2 text-xs text-[#231108] bg-[#FFFDF9] border border-[#D4C5B2] rounded-lg"
                                            />
                                            <input
                                              type="number"
                                              min="1"
                                              step="0.01"
                                              value={editVarPriceUsd}
                                              onChange={(e) => setEditVarPriceUsd(e.target.value)}
                                              placeholder="USD Price"
                                              className="px-2.5 py-2 text-xs font-mono-data text-[#231108] bg-[#FFFDF9] border border-[#D4C5B2] rounded-lg"
                                            />
                                            <input
                                              type="number"
                                              min="0"
                                              value={editVarStock}
                                              onChange={(e) => setEditVarStock(e.target.value)}
                                              placeholder="Stock"
                                              className="px-2.5 py-2 text-xs font-mono-data text-[#231108] bg-[#FFFDF9] border border-[#D4C5B2] rounded-lg"
                                            />
                                          </div>
                                          <div className="flex flex-wrap items-center justify-between gap-2.5">
                                            <div className="flex items-center gap-2">
                                              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] bg-[#FFFDF9] border border-[#D4C5B2] hover:border-[#B85312] rounded-lg text-xs text-[#231108] cursor-pointer">
                                                <ImagePlus className="w-3.5 h-3.5 text-[#B85312]" />
                                                <span>
                                                  {editVarPhotoPreview ? 'Change Photo' : 'Upload Photo'}
                                                </span>
                                                <input
                                                  type="file"
                                                  accept="image/jpeg,image/png,image/webp"
                                                  onChange={(e) => {
                                                    const f = e.target.files?.[0];
                                                    if (f) void handleEditVarPhotoSelect(f);
                                                    e.target.value = '';
                                                  }}
                                                  className="hidden"
                                                />
                                              </label>
                                              {editVarPhotoPreview && (
                                                <img
                                                  src={editVarPhotoPreview}
                                                  alt={editVarLabel}
                                                  className="w-9 h-9 rounded-lg object-cover border border-[#D4C5B2]"
                                                />
                                              )}
                                            </div>
                                            <button
                                              type="button"
                                              disabled={savingEditVar}
                                              onClick={() => void handleSaveEditedVariation(item, v)}
                                              className="px-4 py-1.5 min-h-[34px] bg-[#B85312] text-white text-xs font-semibold rounded-lg hover:bg-[#A0460E] disabled:opacity-50 cursor-pointer"
                                            >
                                              {savingEditVar ? 'Saving...' : 'Save Variation'}
                                            </button>
                                          </div>
                                        </div>
                                      );
                                    }

                                    return (
                                      <div
                                        key={v.id}
                                        className="p-2.5 bg-[#F5EFE6] border border-[#DFD3C3] rounded-xl flex items-center gap-3"
                                      >
                                        <div className="w-11 h-11 rounded-lg overflow-hidden bg-[#FFFDF9] border border-[#DFD3C3] shrink-0">
                                          <ProductVisual
                                            imageUrl={v.imageUrl || item.imageUrl}
                                            visualVariant={item.visualVariant}
                                            title={v.label}
                                            category={item.category}
                                          />
                                        </div>
                                        <div className="flex-1 min-w-0">
                                          <p className="text-xs font-semibold text-[#231108] truncate">
                                            {v.label}
                                          </p>
                                          <p className="text-[11px] font-mono-data text-[#624B3B]">
                                            {formatMoneyFromUsdCents(v.priceUsdCents, currency)} ·{' '}
                                            {v.stock} left
                                          </p>
                                        </div>
                                        <button
                                          type="button"
                                          onClick={() => handleStartEditVariation(v)}
                                          className="p-1.5 text-[#624B3B] hover:text-[#231108] cursor-pointer"
                                          aria-label={`Edit variation ${v.label}`}
                                        >
                                          <Pencil className="w-3.5 h-3.5" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => void handleDeleteExistingVariation(item, v.id)}
                                          className="p-1.5 text-[#624B3B] hover:text-[#A0460E] cursor-pointer"
                                          aria-label={`Delete variation ${v.label}`}
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}

                              <div className="p-3 bg-[#F5EFE6] border border-[#DFD3C3] rounded-xl space-y-3">
                                <p className="text-xs font-medium text-[#B85312]">
                                  Add Variation Option + Photo
                                </p>
                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                                  <input
                                    type="text"
                                    maxLength={60}
                                    value={newVarLabel}
                                    onChange={(e) => setNewVarLabel(e.target.value)}
                                    placeholder="Option name (e.g. Emerald)"
                                    className="px-3 py-2 text-xs text-[#231108] placeholder:text-[#8E7664] bg-[#FFFDF9] border border-[#D4C5B2] rounded-lg"
                                  />
                                  <input
                                    type="number"
                                    min="1"
                                    step="0.01"
                                    value={newVarPriceUsd}
                                    onChange={(e) => setNewVarPriceUsd(e.target.value)}
                                    placeholder="USD Price"
                                    className="px-3 py-2 text-xs font-mono-data text-[#231108] bg-[#FFFDF9] border border-[#D4C5B2] rounded-lg"
                                  />
                                  <input
                                    type="number"
                                    min="0"
                                    value={newVarStock}
                                    onChange={(e) => setNewVarStock(e.target.value)}
                                    placeholder="Stock"
                                    className="px-3 py-2 text-xs font-mono-data text-[#231108] bg-[#FFFDF9] border border-[#D4C5B2] rounded-lg"
                                  />
                                </div>

                                <div className="flex flex-wrap items-center justify-between gap-3">
                                  <div className="flex items-center gap-2.5">
                                    <label className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[36px] bg-[#FFFDF9] border border-[#D4C5B2] hover:border-[#B85312] rounded-lg text-xs text-[#231108] cursor-pointer">
                                      <ImagePlus className="w-3.5 h-3.5 text-[#B85312]" />
                                      <span>
                                        {newVarPhotoPreview ? 'Change Photo' : 'Upload Photo'}
                                      </span>
                                      <input
                                        type="file"
                                        accept="image/jpeg,image/png,image/webp"
                                        onChange={(e) => {
                                          const f = e.target.files?.[0];
                                          if (f) void handleExistingVarPhotoSelect(f);
                                          e.target.value = '';
                                        }}
                                        className="hidden"
                                      />
                                    </label>
                                    {newVarPhotoPreview && (
                                      <img
                                        src={newVarPhotoPreview}
                                        alt="New variation preview"
                                        className="w-10 h-10 rounded-lg object-cover border border-[#D4C5B2]"
                                      />
                                    )}
                                  </div>

                                  <button
                                    type="button"
                                    disabled={savingNewVariation}
                                    onClick={() => void handleAddVariationToProduct(item)}
                                    className="px-4 py-2 min-h-[36px] bg-[#B85312] text-white text-xs font-semibold rounded-lg hover:bg-[#A0460E] disabled:opacity-50 cursor-pointer"
                                  >
                                    {savingNewVariation ? 'Saving...' : 'Save Variation'}
                                  </button>
                                </div>

                                {existingVariationError && (
                                  <p className="text-xs text-[#196432]">{existingVariationError}</p>
                                )}
                              </div>
                            </div>
                          )}

                          {isManagingSpecs && (
                            <div className="pt-4 border-t border-[#DFD3C3] space-y-3">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <p className="text-xs font-semibold text-[#231108]">
                                  Specifications for {item.title} ({draftSpecs.length}/{MAX_PRODUCT_SPECS})
                                </p>
                                <button
                                  type="button"
                                  onClick={() => handleAddDraftSpec()}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[34px] bg-[#F5EFE6] border border-[#D4C5B2] hover:border-[#B85312] text-xs font-medium text-[#231108] rounded-lg whitespace-nowrap cursor-pointer"
                                >
                                  <Plus className="w-3.5 h-3.5 text-[#B85312]" />
                                  <span>Add Spec</span>
                                </button>
                              </div>

                              {draftSpecs.length < MAX_PRODUCT_SPECS && (
                                <div className="flex flex-wrap gap-1.5">
                                  {QUICK_SPEC_PRESETS.filter(
                                    (preset) =>
                                      !draftSpecs.some(
                                        (s) => s.label.trim().toLowerCase() === preset.toLowerCase()
                                      )
                                  ).map((preset) => (
                                    <button
                                      key={preset}
                                      type="button"
                                      onClick={() => handleAddDraftSpec(preset)}
                                      className="px-2.5 py-1 text-[11px] bg-[#F5EFE6] border border-[#DFD3C3] hover:border-[#B85312] text-[#624B3B] hover:text-[#231108] rounded-lg transition-colors cursor-pointer"
                                    >
                                      + {preset}
                                    </button>
                                  ))}
                                </div>
                              )}

                              {draftSpecs.length === 0 ? (
                                <p className="text-xs text-[#624B3B]">
                                  No item specifications yet. Click &ldquo;Add Spec&rdquo; or choose a preset above.
                                </p>
                              ) : (
                                <div className="space-y-2">
                                  {draftSpecs.map((spec, idx) => (
                                    <div
                                      key={spec.id}
                                      className="grid grid-cols-1 sm:grid-cols-12 gap-2 p-2.5 bg-[#F5EFE6] border border-[#DFD3C3] rounded-xl items-center"
                                    >
                                      <input
                                        type="text"
                                        maxLength={60}
                                        value={spec.label}
                                        onChange={(e) =>
                                          handleUpdateDraftSpec(spec.id, { label: e.target.value })
                                        }
                                        placeholder={`Spec #${idx + 1} (e.g. Dimensions)`}
                                        className="sm:col-span-5 px-2.5 py-2 text-xs text-[#231108] placeholder:text-[#8E7664] bg-[#FFFDF9] border border-[#D4C5B2] rounded-lg focus:outline-none focus:border-[#B85312]"
                                      />
                                      <div className="sm:col-span-7 flex items-center gap-2">
                                        <input
                                          type="text"
                                          maxLength={180}
                                          value={spec.value}
                                          onChange={(e) =>
                                            handleUpdateDraftSpec(spec.id, { value: e.target.value })
                                          }
                                          placeholder="Value (e.g. 340 × 180 mm)"
                                          className="flex-1 min-w-0 px-2.5 py-2 text-xs text-[#231108] placeholder:text-[#8E7664] bg-[#FFFDF9] border border-[#D4C5B2] rounded-lg focus:outline-none focus:border-[#B85312]"
                                        />
                                        <button
                                          type="button"
                                          onClick={() => handleRemoveDraftSpec(spec.id)}
                                          className="p-2 min-h-[34px] min-w-[34px] flex items-center justify-center text-[#624B3B] hover:text-[#A0460E] cursor-pointer"
                                          aria-label={`Remove spec ${idx + 1}`}
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}

                              {existingSpecError && (
                                <p className="text-xs text-[#196432]">{existingSpecError}</p>
                              )}

                              <div className="flex justify-end">
                                <button
                                  type="button"
                                  disabled={savingSpecs}
                                  onClick={() => void handleSaveExistingSpecs(item)}
                                  className="px-4 py-2 min-h-[36px] bg-[#B85312] text-white text-xs font-semibold rounded-lg hover:bg-[#A0460E] disabled:opacity-50 cursor-pointer"
                                >
                                  {savingSpecs ? 'Saving...' : 'Save Specifications'}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="space-y-4">
                <h2 className="text-xl font-semibold text-[#231108]">
                  International Fulfillment Queue
                </h2>
                {loadingOrders ? (
                  <p className="text-sm text-[#624B3B]">Loading incoming orders...</p>
                ) : vendorOrders.length === 0 ? (
                  <div className="p-6 bg-[#FFFDF9] border border-[#DFD3C3] rounded-2xl text-sm text-[#624B3B]">
                    No incoming orders require fulfillment yet.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {vendorOrders.map((order) => {
                      const transition = NEXT_STATUS_MAP[order.status];
                      return (
                        <div
                          key={order.id}
                          className="bg-[#FFFDF9] border border-[#DFD3C3] rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                        >
                          <div>
                            <div className="flex items-center gap-2 text-xs">
                              <span className="font-mono-data font-semibold text-[#231108]">
                                {order.trackingNumber}
                              </span>
                              <span className="text-[#7A6252]">·</span>
                              <span className="text-[#B85312] font-medium">{order.status}</span>
                            </div>
                            <p className="mt-1 text-sm font-medium text-[#231108]">
                              {order.items
                                .map(
                                  (i) =>
                                    `${i.quantity}× ${i.title}${
                                      i.variationLabel ? ` (${i.variationLabel})` : ''
                                    }`
                                )
                                .join(', ')}
                            </p>
                            <p className="text-xs text-[#624B3B]">
                              Destination: {order.shippingCity}, {order.shippingCountry} ({order.carrier})
                            </p>
                          </div>
                          {order.trackingNumber === 'PENDING' ? (
                            <span className="text-xs font-medium text-[#B85312] whitespace-nowrap shrink-0">
                              Tracking Pending (Owner issues in 2–3 days)
                            </span>
                          ) : (
                            transition && (
                              <button
                                type="button"
                                onClick={() => void handleAdvanceShipment(order)}
                                className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[38px] bg-[#B85312] text-white text-xs font-semibold rounded-xl hover:bg-[#A0460E] whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                <span>{transition.label}</span>
                                <ArrowRight className="w-3.5 h-3.5" />
                              </button>
                            )
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>

        <PayoutSettingsPanel currency={currency} orders={vendorOrders} />
      </div>

      {editingProduct && firebaseUser && (
        <EditProductModal
          product={editingProduct}
          currency={currency}
          ownerUid={firebaseUser.uid}
          onClose={() => setEditingProduct(null)}
          onSaved={async (message) => {
            setHubMessage(message);
            await syncAllCatalogs();
          }}
        />
      )}
    </section>
  );
}
