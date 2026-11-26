import { Check, Flame, Lock, Minus, Plus, Snowflake } from 'lucide-react';
import {
  formatUsdDelta,
  type AllergenTag,
  type OptionGroupDto,
  type ProductDetailDto,
  type TemperatureMode
} from '@coffee/shared';

export function isFoodProduct(product: ProductDetailDto): boolean {
  return product.optionGroups.some((g) => g.code === 'warming');
}

export function getServingBadgeLabel(mode: TemperatureMode): string {
  switch (mode) {
    case 'hot_only':
      return 'Hot Only';
    case 'iced_only':
      return 'Iced Only';
    case 'hot_and_iced':
      return 'Hot & Iced';
  }
}

function getMilkTypeTag(code: string): string {
  if (code === 'no_milk') return 'Black';
  if (code === 'whole' || code === 'skim') return 'Dairy';
  return 'Plant-based';
}

function getSweetnessDots(code: string, label = ''): number {
  const match = `${code} ${label}`.match(/(\d+)/);
  if (match) {
    const pct = Number.parseInt(match[1]!, 10);
    if (pct <= 0) return 0;
    if (pct <= 30) return 1;
    if (pct <= 60) return 2;
    if (pct <= 85) return 3;
    return 4;
  }
  return 2;
}

function getIceCubesCount(code: string, label = ''): number {
  const combined = `${code} ${label}`.toLowerCase();
  if (combined.includes('no') || combined.includes('zero')) return 0;
  if (combined.includes('less') || combined.includes('light')) return 1;
  if (combined.includes('extra') || combined.includes('more') || combined.includes('heavy')) return 3;
  return 2;
}

export function getInitialSelections(product: ProductDetailDto): Map<string, string[]> {
  const map = new Map<string, string[]>();
  const tempGroup = product.optionGroups.find((g) => g.code === 'temperature');
  let isIced = product.temperatureMode === 'iced_only';

  if (product.temperatureMode === 'hot_and_iced' && tempGroup) {
    const defaultId =
      tempGroup.defaultOptionValueId ??
      tempGroup.values.find((v) => v.isAvailable)?.id ??
      tempGroup.values[0]?.id;
    if (defaultId) {
      map.set(tempGroup.id, [defaultId]);
      const chosen = tempGroup.values.find((v) => v.id === defaultId);
      isIced = chosen?.code === 'iced';
    }
  }

  for (const grp of product.optionGroups) {
    if (grp.code === 'temperature') continue;
    if (grp.onlyWhenIced && !isIced) continue;
    if (grp.selectionType === 'single' && grp.isRequired) {
      const preferred = grp.values.find(
        (v) => v.id === grp.defaultOptionValueId && v.isAvailable && (!v.onlyWhenIced || isIced)
      );
      const fallback = grp.values.find((v) => v.isAvailable && (!v.onlyWhenIced || isIced));
      const picked = preferred ?? fallback;
      if (picked) {
        map.set(grp.id, [picked.id]);
      }
    } else if (grp.selectionType === 'multi') {
      map.set(grp.id, []);
    }
  }

  return map;
}

export function computeVisibleGroups(
  product: ProductDetailDto | undefined,
  selections: Map<string, string[]>
): { isIced: boolean; visibleGroups: OptionGroupDto[] } {
  if (!product) return { isIced: false, visibleGroups: [] };

  let isIced = false;
  if (product.temperatureMode === 'iced_only') {
    isIced = true;
  } else if (product.temperatureMode !== 'hot_only') {
    const tempGrp = product.optionGroups.find((g) => g.code === 'temperature');
    if (tempGrp) {
      const selectedId = (selections.get(tempGrp.id) ?? [])[0];
      isIced = tempGrp.values.find((v) => v.id === selectedId)?.code === 'iced';
    }
  }

  const visibleGroups = product.optionGroups
    .filter((g) => !g.onlyWhenIced || isIced)
    .map((g) => {
      const tempFiltered = g.values.filter((v) => !v.onlyWhenIced || isIced);
      if (g.code !== 'milk') {
        return { ...g, values: tempFiltered };
      }
      const defaultVal = g.values.find((v) => v.id === g.defaultOptionValueId);
      const hideNoMilk = Boolean(defaultVal && defaultVal.code !== 'no_milk');
      if (!hideNoMilk) {
        return { ...g, values: tempFiltered };
      }
      const selectedMilkIds = new Set(selections.get(g.id) ?? []);
      return {
        ...g,
        values: tempFiltered.filter((v) => v.code !== 'no_milk' || selectedMilkIds.has(v.id))
      };
    });

  return { isIced, visibleGroups };
}

export function computeDrinkConfiguration({
  product,
  visibleGroups,
  selections,
  optionQuantities,
  quantity,
  basePriceOverrideCents
}: {
  product: ProductDetailDto | undefined;
  visibleGroups: OptionGroupDto[];
  selections: Map<string, string[]>;
  optionQuantities: Map<string, number>;
  quantity: number;
  basePriceOverrideCents?: number;
}) {
  if (!product) {
    return {
      selectedOptionIds: [] as string[],
      selectedOptionQuantities: {} as Record<string, number>,
      unitTotalCents: basePriceOverrideCents ?? 0,
      lineTotalCents: (basePriceOverrideCents ?? 0) * quantity,
      summaryLabels: [] as string[],
      effectiveAllergens: [] as AllergenTag[],
      effectiveDietaryTags: [] as NonNullable<ProductDetailDto['dietaryTags']>,
      allClaimsVerified: false
    };
  }

  const foodItem = isFoodProduct(product);
  const ids: string[] = [];
  const qtyRecord: Record<string, number> = {};
  const labels: string[] = [];
  const allergenSet = new Set<AllergenTag>(product.allergens ?? []);
  let claimsVerified = product.allergenClaimStatus === 'merchant_verified';
  if (!foodItem) {
    if (product.temperatureMode === 'hot_only') {
      labels.push('Hot');
    } else if (product.temperatureMode === 'iced_only') {
      labels.push('Iced');
    }
  }
  let delta = 0;

  for (const grp of visibleGroups) {
    const pickedIds = selections.get(grp.id) ?? [];
    for (const val of grp.values) {
      if (pickedIds.includes(val.id)) {
        const maxQty = grp.selectionType === 'multi' ? Math.max(1, val.maxQuantity ?? 1) : 1;
        const optQty =
          grp.selectionType === 'multi'
            ? Math.max(1, Math.min(maxQty, optionQuantities.get(val.id) ?? 1))
            : 1;
        ids.push(val.id);
        if (optQty > 1) {
          qtyRecord[val.id] = optQty;
        }
        const isAddon = grp.code === 'addon' || grp.code === 'food_addons';
        labels.push(
          isAddon
            ? optQty > 1
              ? `+${optQty}× ${val.label}`
              : `+${val.label}`
            : optQty > 1
              ? `${optQty}× ${val.label}`
              : val.label
        );
        delta += val.priceDeltaCents * optQty;
        for (const alg of val.allergens ?? []) {
          allergenSet.add(alg);
        }
        if ((val.allergens?.length ?? 0) > 0 && val.allergenClaimStatus !== 'merchant_verified') {
          claimsVerified = false;
        }
      }
    }
  }

  const filteredDietary = (product.dietaryTags ?? []).filter((tag) => {
    if ((tag === 'dairy_free' || tag === 'vegan') && allergenSet.has('dairy')) return false;
    if (tag === 'nut_free' && (allergenSet.has('nuts') || allergenSet.has('peanuts'))) return false;
    if (tag === 'gluten_free' && allergenSet.has('gluten')) return false;
    return true;
  });

  const basePrice = basePriceOverrideCents ?? product.basePriceCents;
  const unit = Math.max(0, basePrice + delta);
  return {
    selectedOptionIds: ids,
    selectedOptionQuantities: qtyRecord,
    unitTotalCents: unit,
    lineTotalCents: unit * quantity,
    summaryLabels: labels,
    effectiveAllergens: Array.from(allergenSet),
    effectiveDietaryTags: filteredDietary,
    allClaimsVerified: claimsVerified
  };
}

export function nextSelectionsOnOptionClick(
  prev: Map<string, string[]>,
  product: ProductDetailDto | undefined,
  group: OptionGroupDto,
  valueId: string
): Map<string, string[]> {
  const next = new Map(prev);
  if (group.selectionType === 'single') {
    next.set(group.id, [valueId]);

    if (group.code === 'temperature' && product) {
      const pickedCode = group.values.find((v) => v.id === valueId)?.code;
      const nextIsIced = pickedCode === 'iced';

      for (const g of product.optionGroups) {
        if (g.onlyWhenIced) {
          if (!nextIsIced) {
            next.delete(g.id);
          } else if (!next.get(g.id)?.length) {
            const def =
              g.values.find((v) => v.id === g.defaultOptionValueId && v.isAvailable) ??
              g.values.find((v) => v.isAvailable);
            if (def) next.set(g.id, [def.id]);
          }
        } else if (!nextIsIced) {
          const icedOnlyIds = new Set(g.values.filter((v) => v.onlyWhenIced).map((v) => v.id));
          if (icedOnlyIds.size > 0) {
            next.set(
              g.id,
              (next.get(g.id) ?? []).filter((id) => !icedOnlyIds.has(id))
            );
          }
        }
      }
    }
  } else {
    const current = next.get(group.id) ?? [];
    if (current.includes(valueId)) {
      next.set(
        group.id,
        current.filter((id) => id !== valueId)
      );
    } else {
      next.set(group.id, [...current, valueId]);
    }
  }
  return next;
}

function CupSizeGraphic({
  code,
  label = '',
  active
}: {
  code: string;
  label?: string;
  active: boolean;
}) {
  const ozMatch = `${label} ${code}`.match(/(\d+)\s*oz/i);
  let cupHeight = 34;
  let cupWidth = 27;
  if (ozMatch) {
    const oz = Number.parseInt(ozMatch[1]!, 10);
    if (oz <= 9) {
      cupHeight = 29;
      cupWidth = 23;
    } else if (oz <= 13) {
      cupHeight = 34;
      cupWidth = 27;
    } else if (oz <= 17) {
      cupHeight = 40;
      cupWidth = 31;
    } else {
      cupHeight = 45;
      cupWidth = 34;
    }
  } else if (code.toLowerCase().includes('large') || code.toLowerCase().includes('xl')) {
    cupHeight = 42;
    cupWidth = 32;
  } else if (code.toLowerCase().includes('small') || code.toLowerCase().includes('short')) {
    cupHeight = 29;
    cupWidth = 23;
  }

  return (
    <span
      className="flex h-14 w-14 items-center justify-center rounded-full transition-all"
      style={{
        backgroundColor: active ? 'var(--accent-tint)' : 'var(--bg-subtle)',
        color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
        boxShadow: active ? 'inset 0 0 0 2px var(--accent-primary)' : 'none'
      }}
      aria-hidden="true"
    >
      <svg
        width={cupWidth}
        height={cupHeight}
        viewBox="0 0 36 46"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path
          d="M5 10.5C5 9.12 6.12 8 7.5 8H28.5C29.88 8 31 9.12 31 10.5V12.5H5V10.5Z"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        <path
          d="M9 8L10.5 4.5H25.5L27 8"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M8 12.5L10.8 40.5C10.95 41.9 12.1 43 13.5 43H22.5C23.9 43 25.05 41.9 25.2 40.5L28 12.5H8Z"
          fill={active ? 'currentColor' : 'none'}
          fillOpacity={active ? 0.14 : 0}
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        <path
          d="M9.4 22H26.6M10.1 31H25.9"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
        <circle cx="18" cy="26.5" r="2.2" fill="currentColor" />
      </svg>
    </span>
  );
}

function GroupLockBadge() {
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold"
      style={{
        backgroundColor: 'var(--bg-subtle)',
        color: 'var(--text-secondary)'
      }}
    >
      <Lock className="h-3 w-3" aria-hidden="true" />
      <span>Locked by recipe</span>
    </span>
  );
}

export function DrinkConfiguratorPanel({
  visibleGroups,
  selections,
  optionQuantities,
  optionLimitsByValueId,
  lockedGroupIds,
  disableNote = false,
  note,
  onOptionClick,
  onOptionQuantityChange,
  onNoteChange,
  noteInputId = 'barista-note',
  notePlaceholder = 'Optional note for the barista (e.g. extra hot, light foam)…'
}: {
  visibleGroups: OptionGroupDto[];
  selections: Map<string, string[]>;
  optionQuantities: Map<string, number>;
  optionLimitsByValueId?: Map<string, number>;
  lockedGroupIds?: ReadonlySet<string>;
  disableNote?: boolean;
  note: string;
  onOptionClick: (group: OptionGroupDto, valueId: string) => void;
  onOptionQuantityChange: (optionValueId: string, delta: number, maxQty: number) => void;
  onNoteChange: (nextNote: string) => void;
  noteInputId?: string;
  notePlaceholder?: string;
}) {
  return (
    <div className="space-y-6">
      {visibleGroups.map((group) => {
        const chosenIds = selections.get(group.id) ?? [];
        const isGroupLocked = Boolean(lockedGroupIds?.has(group.id));

        if (group.code === 'temperature') {
          return (
            <fieldset key={group.id} className="animate-section-reveal space-y-2.5">
              <legend className="flex flex-wrap items-center gap-2">
                <span className="text-[1rem] font-bold tracking-tight">{group.name}</span>
                <span className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                  Choose 1
                </span>
                {isGroupLocked ? <GroupLockBadge /> : null}
              </legend>
              <div className="grid grid-cols-2 gap-3">
                {group.values.map((val) => {
                  const active = chosenIds.includes(val.id);
                  const disabled = !val.isAvailable || isGroupLocked;
                  const isIcedVal = val.code === 'iced';
                  return (
                    <button
                      key={val.id}
                      type="button"
                      disabled={disabled}
                      aria-pressed={active}
                      onClick={() => onOptionClick(group, val.id)}
                      className="flex min-h-[52px] items-center justify-center gap-2 rounded-2xl border px-4 py-2.5 text-[0.9375rem] font-bold transition-all duration-150 active:scale-[0.98] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                      style={{
                        backgroundColor: active ? 'var(--accent-tint)' : 'var(--bg-surface)',
                        borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)',
                        color: active ? 'var(--accent-primary)' : 'var(--text-primary)'
                      }}
                    >
                      {isIcedVal ? (
                        <Snowflake className="h-4 w-4 shrink-0" aria-hidden="true" />
                      ) : (
                        <Flame className="h-4 w-4 shrink-0" aria-hidden="true" />
                      )}
                      <span>{val.label}</span>
                    </button>
                  );
                })}
              </div>
            </fieldset>
          );
        }

        if (group.code === 'size') {
          return (
            <fieldset key={group.id} className="animate-section-reveal space-y-3">
              <legend className="flex flex-wrap items-center gap-2">
                <span className="text-[1rem] font-bold tracking-tight">{group.name}</span>
                <span
                  className="text-[0.8125rem] font-normal"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Choose 1
                </span>
                {isGroupLocked ? <GroupLockBadge /> : null}
              </legend>

              <div className="grid grid-cols-2 gap-3 sm:flex sm:flex-wrap sm:items-stretch">
                {group.values.map((val) => {
                  const active = chosenIds.includes(val.id);
                  const isSoldOut = !val.isAvailable;
                  const disabled = isSoldOut || isGroupLocked;
                  return (
                    <button
                      key={val.id}
                      type="button"
                      disabled={disabled}
                      aria-pressed={active}
                      onClick={() => onOptionClick(group, val.id)}
                      className="group flex min-w-[120px] flex-col items-center gap-2 rounded-2xl border px-3 py-3 text-center transition-all duration-150 active:scale-[0.97] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                      style={{
                        backgroundColor: active ? 'var(--accent-tint)' : 'var(--bg-surface)',
                        borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)'
                      }}
                    >
                      <CupSizeGraphic code={val.code} label={val.label} active={active} />
                      <div className="space-y-0.5">
                        <div
                          className="text-[0.8125rem] font-bold leading-tight"
                          style={{
                            color: active ? 'var(--accent-primary)' : 'var(--text-primary)'
                          }}
                        >
                          {val.label}
                        </div>
                        <div
                          className="tabular-nums text-[0.75rem] font-medium"
                          style={{
                            color: active ? 'var(--accent-primary)' : 'var(--text-secondary)'
                          }}
                        >
                          {val.priceDeltaCents > 0 ? formatUsdDelta(val.priceDeltaCents) : 'Included'}
                        </div>
                        {isSoldOut ? (
                          <div
                            className="text-[0.6875rem] font-medium"
                            style={{ color: 'var(--signal-danger)' }}
                          >
                            Sold out
                          </div>
                        ) : null}
                      </div>
                    </button>
                  );
                })}
              </div>
            </fieldset>
          );
        }

        if (group.code === 'ice_level') {
          return (
            <fieldset key={group.id} className="animate-section-reveal space-y-2.5">
              <legend className="flex flex-wrap items-center gap-2">
                <span className="text-[1rem] font-bold tracking-tight">{group.name}</span>
                <span className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                  Choose 1
                </span>
                {isGroupLocked ? <GroupLockBadge /> : null}
              </legend>
              <div className="grid grid-cols-3 gap-2.5">
                {group.values.map((val) => {
                  const active = chosenIds.includes(val.id);
                  const disabled = !val.isAvailable || isGroupLocked;
                  const cubes = getIceCubesCount(val.code, val.label);
                  return (
                    <button
                      key={val.id}
                      type="button"
                      disabled={disabled}
                      aria-pressed={active}
                      onClick={() => onOptionClick(group, val.id)}
                      className="flex min-h-[60px] flex-col items-center justify-center gap-1.5 rounded-2xl border px-2 py-2.5 text-center transition-all duration-150 active:scale-[0.97] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                      style={{
                        backgroundColor: active ? 'var(--accent-tint)' : 'var(--bg-surface)',
                        borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)',
                        color: active ? 'var(--accent-primary)' : 'var(--text-primary)'
                      }}
                    >
                      <span className="flex items-center gap-1" aria-hidden="true">
                        {[1, 2, 3].map((idx) => (
                          <span
                            key={idx}
                            className="h-2.5 w-2.5 rounded-[3px] border"
                            style={{
                              borderColor:
                                idx <= cubes ? 'currentColor' : 'var(--border-subtle)',
                              backgroundColor:
                                idx <= cubes
                                  ? active
                                    ? 'var(--accent-primary)'
                                    : 'var(--text-secondary)'
                                  : 'transparent',
                              opacity: idx <= cubes ? 1 : 0.35
                            }}
                          />
                        ))}
                      </span>
                      <span className="text-[0.8125rem] font-semibold leading-tight">
                        {val.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </fieldset>
          );
        }

        if (group.code === 'sweetness') {
          return (
            <fieldset key={group.id} className="animate-section-reveal space-y-2.5">
              <legend className="flex flex-wrap items-center gap-2">
                <span className="text-[1rem] font-bold tracking-tight">{group.name}</span>
                <span className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                  {group.isRequired ? 'Choose 1' : 'Optional'}
                </span>
                {isGroupLocked ? <GroupLockBadge /> : null}
              </legend>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {group.values.map((val) => {
                  const active = chosenIds.includes(val.id);
                  const disabled = !val.isAvailable || isGroupLocked;
                  const dots = getSweetnessDots(val.code, val.label);
                  return (
                    <button
                      key={val.id}
                      type="button"
                      disabled={disabled}
                      aria-pressed={active}
                      onClick={() => onOptionClick(group, val.id)}
                      className="flex min-h-[48px] items-center justify-between gap-2 rounded-2xl border px-3.5 py-2 text-left transition-all duration-150 active:scale-[0.98] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                      style={{
                        backgroundColor: active ? 'var(--accent-tint)' : 'var(--bg-surface)',
                        borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)',
                        color: active ? 'var(--accent-primary)' : 'var(--text-primary)'
                      }}
                    >
                      <span className="text-[0.875rem] font-semibold leading-tight">
                        {val.label}
                      </span>
                      <span className="flex shrink-0 items-center gap-0.5" aria-hidden="true">
                        {[1, 2, 3, 4].map((idx) => (
                          <span
                            key={idx}
                            className="h-1.5 w-1.5 rounded-full"
                            style={{
                              backgroundColor:
                                idx <= dots
                                  ? active
                                    ? 'var(--accent-primary)'
                                    : 'var(--text-secondary)'
                                  : 'var(--border-subtle)'
                            }}
                          />
                        ))}
                      </span>
                    </button>
                  );
                })}
              </div>
            </fieldset>
          );
        }

        const isMulti = group.selectionType === 'multi';
        return (
          <fieldset key={group.id} className="animate-section-reveal space-y-2.5">
            <legend className="flex flex-wrap items-center gap-2">
              <span className="text-[1rem] font-bold tracking-tight">{group.name}</span>
              <span
                className="text-[0.8125rem] font-normal"
                style={{ color: 'var(--text-secondary)' }}
              >
                {isMulti
                  ? 'Optional · Select any'
                  : group.isRequired
                    ? 'Choose 1'
                    : 'Optional'}
              </span>
              {isGroupLocked ? <GroupLockBadge /> : null}
            </legend>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {group.values.map((val) => {
                const active = chosenIds.includes(val.id);
                const optionServerMax = optionLimitsByValueId?.get(val.id);
                const maxQty = isMulti
                  ? Math.max(
                      1,
                      optionServerMax !== undefined
                        ? Math.min(val.maxQuantity ?? 1, optionServerMax)
                        : (val.maxQuantity ?? 1)
                    )
                  : 1;
                const isSoldOut = !val.isAvailable || optionServerMax === 0;
                const disabled = isSoldOut || isGroupLocked;
                const milkTag = group.code === 'milk' ? getMilkTypeTag(val.code) : null;
                const optionQty = active
                  ? Math.max(1, Math.min(maxQty, optionQuantities.get(val.id) ?? 1))
                  : 1;
                const showMultiQtyStepper = isMulti && active && maxQty > 1 && !isGroupLocked;

                return (
                  <div key={val.id} className="flex items-stretch gap-2">
                    <button
                      type="button"
                      disabled={disabled}
                      aria-pressed={active}
                      onClick={() => onOptionClick(group, val.id)}
                      className="flex min-h-[52px] min-w-0 flex-1 items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5 text-left transition-all duration-150 active:scale-[0.98] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                      style={{
                        backgroundColor: active ? 'var(--accent-tint)' : 'var(--bg-surface)',
                        borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)'
                      }}
                    >
                      <span className="flex min-w-0 items-center gap-3">
                        <span
                          className={`flex h-5 w-5 shrink-0 items-center justify-center border-2 transition-colors ${
                            isMulti ? 'rounded-md' : 'rounded-full'
                          }`}
                          style={{
                            borderColor: active
                              ? 'var(--accent-primary)'
                              : 'var(--text-secondary)',
                            backgroundColor:
                              active && isMulti ? 'var(--accent-primary)' : 'transparent'
                          }}
                          aria-hidden="true"
                        >
                          {active ? (
                            isMulti ? (
                              <Check
                                className="h-3.5 w-3.5"
                                strokeWidth={3}
                                style={{ color: 'var(--on-accent)' }}
                              />
                            ) : (
                              <span
                                className="h-2.5 w-2.5 rounded-full"
                                style={{ backgroundColor: 'var(--accent-primary)' }}
                              />
                            )
                          ) : null}
                        </span>

                        <span className="min-w-0">
                          <span
                            className="block truncate text-[0.9375rem]"
                            style={{
                              fontWeight: active ? 600 : 500,
                              color: 'var(--text-primary)'
                            }}
                          >
                            {val.label}
                            {isSoldOut ? (
                              <span
                                className="ml-1.5 text-[0.75rem]"
                                style={{ color: 'var(--signal-danger)' }}
                              >
                                (Sold out)
                              </span>
                            ) : null}
                          </span>
                          {milkTag ? (
                            <span
                              aria-hidden="true"
                              className="block text-[0.6875rem] font-medium"
                              style={{ color: 'var(--text-secondary)' }}
                            >
                              {milkTag}
                            </span>
                          ) : null}
                        </span>
                      </span>

                      {val.priceDeltaCents > 0 ? (
                        <span
                          className="tabular-nums shrink-0 rounded-full px-2 py-0.5 text-[0.75rem] font-bold"
                          style={{
                            backgroundColor: active ? 'var(--bg-surface)' : 'var(--bg-subtle)',
                            color: active ? 'var(--accent-primary)' : 'var(--text-secondary)'
                          }}
                        >
                          {formatUsdDelta(val.priceDeltaCents * optionQty)}
                        </span>
                      ) : group.code === 'milk' ? (
                        <span
                          aria-hidden="true"
                          className="shrink-0 text-[0.75rem] font-medium"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          Included
                        </span>
                      ) : isMulti && !active ? (
                        <Plus
                          className="h-4 w-4 shrink-0"
                          style={{ color: 'var(--text-secondary)' }}
                          aria-hidden="true"
                        />
                      ) : null}
                    </button>

                    {showMultiQtyStepper ? (
                      <div
                        role="group"
                        aria-label={`${val.label} quantity`}
                        className="flex min-h-[48px] shrink-0 items-center gap-1 rounded-full border px-1.5"
                        style={{
                          backgroundColor: 'var(--accent-tint)',
                          borderColor: 'var(--accent-primary)'
                        }}
                      >
                        <button
                          type="button"
                          aria-label={`Less ${val.code}`}
                          disabled={optionQty <= 1}
                          onClick={() => onOptionQuantityChange(val.id, -1, maxQty)}
                          className="flex h-9 w-9 items-center justify-center rounded-full transition-colors hover:bg-black/5 disabled:opacity-40 cursor-pointer"
                          style={{ color: 'var(--accent-primary)' }}
                        >
                          <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <span
                          className="tabular-nums min-w-[1.75rem] text-center text-[0.875rem] font-bold"
                          style={{ color: 'var(--accent-primary)' }}
                        >
                          {optionQty}×
                        </span>
                        <button
                          type="button"
                          aria-label={`More ${val.code}`}
                          disabled={optionQty >= maxQty}
                          onClick={() => onOptionQuantityChange(val.id, 1, maxQty)}
                          className="flex h-9 w-9 items-center justify-center rounded-full transition-colors hover:bg-black/5 disabled:opacity-40 cursor-pointer"
                          style={{ color: 'var(--accent-primary)' }}
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </fieldset>
        );
      })}

      {/* Special Instructions */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-[0.9375rem]">
          <label htmlFor={noteInputId} className="font-bold tracking-tight">
            Special Instructions
          </label>
          <span
            className="tabular-nums text-[0.8125rem]"
            style={{ color: 'var(--text-secondary)' }}
          >
            {note.length}/200
          </span>
        </div>
        <textarea
          id={noteInputId}
          rows={2}
          maxLength={200}
          disabled={disableNote}
          value={note}
          onChange={(e) => onNoteChange(e.target.value)}
          placeholder={notePlaceholder}
          className="w-full rounded-2xl p-3.5 text-[0.9375rem] disabled:opacity-60 disabled:cursor-not-allowed"
          style={{
            backgroundColor: 'var(--bg-subtle)',
            color: 'var(--text-primary)'
          }}
        />
      </div>
    </div>
  );
}
