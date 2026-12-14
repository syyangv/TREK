import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { tripsApi } from '../../api/client';
import { useTranslation } from '../../i18n';
import { useAddonStore } from '../../store/addonStore';
import { useAuthStore } from '../../store/authStore';
import { useCanDo } from '../../store/permissionsStore';
import { useTripStore } from '../../store/tripStore';
import { useServerPing } from '../../sync/useServerPing';
import type { PackingItem } from '../../types';
import { getTripRosterState, type TripRosterState } from '../../utils/tripRosterState';
import { useToast } from '../shared/Toast';
import {
  groupPackingItems,
  itemOrderWithCategoryMoved,
  packingCategoryOrder,
  packingProgress,
  packingViewItems,
  type PackingView,
} from './packingListModel';
import { parseImportLines, sortItemsByName } from './packingListPanel.helpers';
import { usePackingBags } from './usePackingBags';
import { usePackingCategoryAssignees } from './usePackingCategoryAssignees';
import { usePackingCategorySharing } from './usePackingCategorySharing';
import { usePackingImport } from './usePackingImport';
import { usePackingItemActions } from './usePackingItemActions';
import { usePackingTemplates } from './usePackingTemplates';

export type { CategoryAssignee } from './usePackingCategoryAssignees';

const PACKING_SORT_KEY = 'trek:packing-sort';

/** The roster events that change who the pickers offer. */
const MEMBER_EVENTS = ['member:added', 'member:updated', 'member:removed'] as const;

export type PackingSort = 'manual' | 'name';

export interface TripMember {
  id: number;
  username: string;
  avatar?: string | null;
  avatar_url?: string | null;
  is_guest?: boolean;
}

export interface PackingListPanelProps {
  tripId: number;
  items: PackingItem[];
  openImportSignal?: number;
  // Raised by the Lists bar's Add list button, which opens the name field here.
  addCategorySignal?: number;
  saveTemplateSignal?: number;
  inlineHeader?: boolean;
  // Lifted so an out-of-panel Apply Template button knows the active view (#1565).
  view?: 'common' | 'personal';
  onViewChange?: (view: 'common' | 'personal') => void;
  // Page-level trip roster (owner + members/guests), preferred over the panel's
  // own fetch so a just-added companion is reflected without a remount.
  tripMembers?: TripMember[];
  rosterState?: TripRosterState;
  // Set from the Lists menu, which sits outside the panel.
  sort?: PackingSort;
  hideDone?: boolean;
  clearCheckedSignal?: number;
  openBagsSignal?: number;
}

/** A-Z or the manual order, remembered per browser. */
export function usePackingSortPreference(): [PackingSort, (next: PackingSort) => void] {
  const [sort, setSortState] = useState<PackingSort>(() => {
    try {
      return localStorage.getItem(PACKING_SORT_KEY) === 'name' ? 'name' : 'manual';
    } catch {
      return 'manual';
    }
  });
  const setSort = (next: PackingSort) => {
    setSortState(next);
    try {
      localStorage.setItem(PACKING_SORT_KEY, next);
    } catch {
      /* storage unavailable: the choice lasts until reload */
    }
  };
  return [sort, setSort];
}

/**
 * Packing list state: trip members + per-category assignees, category grouping
 * and progress, item/category CRUD, bag tracking (weights + members) and the
 * template apply/save + bulk CSV import flows (driven by signal props). The
 * sections below render header, filters, the grouped list, the bag sidebar/
 * modal and the import dialog.
 */
export function usePackingList({
  tripId,
  items,
  openImportSignal = 0,
  addCategorySignal = 0,
  saveTemplateSignal = 0,
  inlineHeader = true,
  view: viewProp,
  onViewChange,
  tripMembers: tripMembersProp,
  rosterState: rosterStateProp,
  sort: sortProp,
  hideDone,
  clearCheckedSignal = 0,
  openBagsSignal = 0,
}: PackingListPanelProps) {
  const [ownFilter, setFilter] = useState('alle'); // 'alle' | 'offen' | 'erledigt'
  // Under the Lists bar the menu decides whether packed items show.
  const filter = hideDone === undefined ? ownFilter : hideDone ? 'offen' : 'alle';
  // A-Z only changes what is shown; the manual order stays stored underneath and
  // comes back when the switch is turned off.
  const [ownSort, setSort] = usePackingSortPreference();
  const sort = sortProp ?? ownSort;
  // Three-tier sharing (#858): 'common' = the group pool (where existing items
  // live — non-breaking), 'personal' = my own list (private + shared-to-me).
  // The page tells the panel which roster it knows; a standalone panel (no
  // roster prop) cannot know whether the trip is solo, so it keeps the upstream
  // default instead of applying a policy to a guess.
  const rosterKnown = rosterStateProp !== undefined || tripMembersProp !== undefined;
  // Fork policy: every packing-list entry point starts in the current user's
  // list. Switching views is a session concern, not a persisted trip preference.
  const [ownView, setOwnView] = useState<'common' | 'personal'>(rosterKnown ? 'personal' : 'common');
  const requestedView = viewProp ?? ownView;
  const setView = onViewChange ?? setOwnView;
  const {
    addPackingItem,
    updatePackingItem,
    deletePackingItem,
    togglePackingItem,
    reorderPackingItems,
    setPackingItemSharing,
    clonePackingItem,
    addPackingContributor,
    removePackingContributor,
  } = useTripStore();
  const can = useCanDo();
  const trip = useTripStore((s) => s.trip);
  const canEdit = can('packing_edit', trip);
  const isAdmin = useAuthStore((s) => s.user?.role === 'admin');
  const currentUserId = useAuthStore((s) => s.user?.id);
  const toast = useToast();
  const { t, locale } = useTranslation();

  // Trip members & category assignees. The page-level roster is the source of
  // truth when provided (it refreshes after a member/guest is added); the panel
  // only fetches its own copy when rendered standalone.
  const [internalMembers, setInternalMembers] = useState<TripMember[]>([]);
  const [internalMembersLoaded, setInternalMembersLoaded] = useState(false);

  const readMembers = useCallback(() => {
    if (tripMembersProp !== undefined) return Promise.resolve();
    return tripsApi
      .getMembers(tripId)
      .then((data) => {
        const all: TripMember[] = [];
        if (data.owner)
          all.push({
            id: data.owner.id,
            username: data.owner.username,
            avatar: data.owner.avatar_url,
            is_guest: false,
          });
        if (data.members)
          all.push(
            ...data.members.map((m: any) => ({
              id: m.id,
              username: m.username,
              avatar: m.avatar_url,
              is_guest: !!m.is_guest,
            }))
          );
        setInternalMembers(all);
        setInternalMembersLoaded(true);
      })
      .catch(() => {
        // A failed roster read is loading, not proof of a solo trip.
        setInternalMembersLoaded(true);
      });
  }, [tripId, tripMembersProp]);

  useEffect(() => {
    void readMembers();
  }, [readMembers]);

  const tripMembers = tripMembersProp ?? internalMembers;
  // An externally supplied empty roster is the page's initial/unhydrated state,
  // not proof of a solo trip: only a completed local read can say "owner alone".
  const rosterState =
    rosterStateProp ??
    getTripRosterState(
      tripMembersProp !== undefined ? tripMembersProp.length > 0 : internalMembersLoaded,
      tripMembers.length
    );
  // Only a RESOLVED solo roster takes the sharing controls away; an unresolved
  // one is loading, not proof that the owner is alone, and a panel with no
  // roster at all keeps the controls it had.
  const hasCompanions = rosterState !== 'solo' || !rosterKnown;
  // A solo trip has nobody to share with, so both views are the same list and
  // the personal one is what the user edited last.
  const view = rosterState === 'solo' ? 'personal' : requestedView;
  // A traveller or guest added, renamed or removed elsewhere: the pickers read the
  // roster again, once per burst (the phone list reads the planner's roster).
  useServerPing(MEMBER_EVENTS, true, readMembers);

  const { categoryAssignees, setAssignees: handleSetAssignees } = usePackingCategoryAssignees({ tripId, t, toast });

  // Split by the active view (#858): Common = group pool (is_private 0), Personal =
  // my own + shared-to-me (is_private 1, already filtered to me by the server).
  // Fork invariants: a panel with no roster at all cannot know whether the trip
  // is solo, so it keeps the whole list it was given; a supplied roster is
  // classified, and a solo one shows one list (both tiers). A loading or
  // collaborative roster splits by the view, so the shared pool never leaks into
  // a personal list.
  const viewItems = useMemo(() => {
    if (!rosterKnown) return items;
    return rosterState === 'solo' ? items : packingViewItems(items, view);
  }, [items, view, rosterState, rosterKnown]);

  const allCategories = useMemo(() => packingCategoryOrder(viewItems, t('packing.defaultCategory')), [viewItems, t]);

  const gruppiert = useMemo(() => {
    const status = filter === 'offen' ? 'open' : filter === 'erledigt' ? 'done' : 'all';
    const groups: Record<string, PackingItem[]> = {};
    for (const group of groupPackingItems(viewItems, status, t('packing.defaultCategory'))) {
      groups[group.category] = sort === 'name' ? sortItemsByName(group.items, locale) : group.items;
    }
    return groups;
  }, [viewItems, filter, sort, locale, t]);

  const { checked: abgehakt, pct: fortschritt, total: viewTotal } = packingProgress(viewItems);

  // A category dropped onto another takes its place; the slice reorders
  // optimistically and rolls back with a toast of its own.
  const moveCategory = (from: string, to: string) => {
    const orderedIds = itemOrderWithCategoryMoved(items, viewItems, from, to, t('packing.defaultCategory'));
    if (orderedIds) void reorderPackingItems(tripId, orderedIds);
  };

  const {
    addingCategory,
    setAddingCategory,
    newCategoryName: newCatName,
    setNewCategoryName: setNewCatName,
    addItemToCategory: handleAddItemToCategory,
    deleteItem: handleDeleteItem,
    addNewCategory: handleAddNewCategory,
    renameCategory: handleRenameCategory,
    deleteCategoryItems: handleDeleteCategory,
    clearChecked,
  } = usePackingItemActions({
    // The actions act on what the panel shows: on a solo trip that is the whole
    // list, not the shared pool alone.
    tripId,
    items,
    visibleItems: viewItems,
    view,
    currentUserId,
    categories: allCategories,
    defaultCategory: t('packing.defaultCategory'),
    actions: { addPackingItem, updatePackingItem, deletePackingItem, togglePackingItem },
    t,
    toast,
    placeholderFrom: 'store',
  });

  const handleClearChecked = async () => {
    if (!confirm(t('packing.confirm.clearChecked', { count: abgehakt }))) return;
    await clearChecked();
  };
  const lastClearSignal = useRef(clearCheckedSignal);
  useEffect(() => {
    if (
      clearCheckedSignal !== lastClearSignal.current &&
      clearCheckedSignal > 0 &&
      confirm(t('packing.confirm.clearChecked', { count: abgehakt }))
    )
      void clearChecked();
    lastClearSignal.current = clearCheckedSignal;
  }, [clearCheckedSignal, abgehakt, clearChecked, t]);

  // Bag tracking — the global toggle is a packing sub-flag surfaced to every
  // authenticated user via the addon store (loaded on app start), not the
  // admin-only endpoint, so non-admin members see weights/bags too.
  const bagTrackingEnabled = useAddonStore((s) => s.bagTracking);
  const addonsLoaded = useAddonStore((s) => s.loaded);
  const loadAddons = useAddonStore((s) => s.loadAddons);
  const [newBagName, setNewBagName] = useState('');
  const [showAddBag, setShowAddBag] = useState(false);
  const [showBagModal, setShowBagModal] = useState(false);

  useEffect(() => {
    if (!addonsLoaded) loadAddons();
  }, [addonsLoaded, loadAddons]);

  // The Lists menu opens the bag overview on a screen too narrow for its sidebar.
  const lastBagsSignal = useRef(openBagsSignal);
  useEffect(() => {
    if (openBagsSignal !== lastBagsSignal.current && openBagsSignal > 0) setShowBagModal(true);
    lastBagsSignal.current = openBagsSignal;
  }, [openBagsSignal]);

  const {
    bags,
    unassignedWeightGrams,
    serverWeightsFresh,
    tryCreateBag,
    createBag: handleCreateBagByName,
    deleteBag: handleDeleteBag,
    updateBag: handleUpdateBag,
    setBagMembers: handleSetBagMembers,
  } = usePackingBags({ tripId, bagTrackingEnabled, t, toast });

  const handleCreateBag = async () => {
    if (!newBagName.trim()) return;
    if (await tryCreateBag(newBagName.trim())) {
      setNewBagName('');
      setShowAddBag(false);
    }
  };

  // Templates
  const [showTemplateDropdown, setShowTemplateDropdown] = useState(false);
  const [showSaveTemplate, setShowSaveTemplate] = useState(false);
  // The fork's scope tiers: a category's menu saves that one list, from the view
  // the user is looking at; the header button saves everything visible.
  const [saveTemplateScope, setSaveTemplateScope] = useState<{ category: string; visibility: PackingView } | null>(
    null
  );
  const [showImportModal, setShowImportModal] = useState(false);
  const lastHandledImportSignal = useRef(openImportSignal);
  const lastHandledAddCategorySignal = useRef(addCategorySignal);
  const lastHandledSaveSignal = useRef(saveTemplateSignal);

  useEffect(() => {
    if (openImportSignal !== lastHandledImportSignal.current && openImportSignal > 0) {
      setShowImportModal(true);
    }
    lastHandledImportSignal.current = openImportSignal;
  }, [openImportSignal]);

  useEffect(() => {
    if (addCategorySignal !== lastHandledAddCategorySignal.current && addCategorySignal > 0) {
      setAddingCategory(true);
    }
    lastHandledAddCategorySignal.current = addCategorySignal;
  }, [addCategorySignal, setAddingCategory]);

  useEffect(() => {
    if (saveTemplateSignal !== lastHandledSaveSignal.current && saveTemplateSignal > 0) {
      setShowSaveTemplate(true);
    }
    lastHandledSaveSignal.current = saveTemplateSignal;
  }, [saveTemplateSignal]);
  const csvInputRef = useRef<HTMLInputElement>(null);
  const templateDropdownRef = useRef<HTMLDivElement>(null);

  const {
    templates: availableTemplates,
    applyingTemplate,
    applyTemplate: handleApplyTemplate,
    saveTemplateName,
    setSaveTemplateName,
    saveAsTemplate,
  } = usePackingTemplates({
    tripId,
    view,
    t,
    toast,
    onApplied: () => setShowTemplateDropdown(false),
    onSaved: () => setShowSaveTemplate(false),
  });

  /**
   * Saves what the user is looking at as a template, with the fork's scope and
   * replacement flow: an existing name is a 409 the user confirms, and the
   * server then replaces that template transactionally.
   */
  const handleSaveAsTemplate = async () => {
    const name = saveTemplateName.trim();
    if (!name) return;
    const options = saveTemplateScope ? { ...saveTemplateScope } : undefined;
    try {
      const saved = await saveAsTemplate(options);
      if (saved === null) return;
      setShowSaveTemplate(false);
      setSaveTemplateName('');
      setSaveTemplateScope(null);
    } catch (error) {
      const response = (error as { response?: { status?: number; data?: { code?: string } } }).response;
      const isTemplateConflict = response?.status === 409 && response.data?.code === 'TEMPLATE_EXISTS';
      if (!isTemplateConflict) {
        toast.error(t('common.error'));
        return;
      }
      if (!window.confirm(t('packing.templateReplaceConfirm', { name }))) return;
      const replaced = await saveAsTemplate({ ...(options ?? {}), overwrite: true });
      if (replaced === null) return;
      setShowSaveTemplate(false);
      setSaveTemplateName('');
      setSaveTemplateScope(null);
    }
  };

  /** Opens the template dialog scoped to one category (its menu's action). */
  const handleOpenSaveTemplate = (category?: string) => {
    setSaveTemplateScope(category ? { category, visibility: view } : null);
    setSaveTemplateName('');
    setShowSaveTemplate(true);
  };

  const handleCancelSaveTemplate = () => {
    setShowSaveTemplate(false);
    setSaveTemplateName('');
    setSaveTemplateScope(null);
  };

  useEffect(() => {
    if (!showTemplateDropdown) return;
    const handler = (e: MouseEvent) => {
      if (templateDropdownRef.current && !templateDropdownRef.current.contains(e.target as Node))
        setShowTemplateDropdown(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showTemplateDropdown]);

  const {
    text: importText,
    setText: setImportText,
    readFile: handleCsvFile,
    runImport: handleBulkImport,
  } = usePackingImport({ tripId, t, toast, onImported: () => setShowImportModal(false), reportEmpty: true });

  const font = { fontFamily: 'var(--font-system)' };

  // ── Three-tier sharing handlers (#858) ──────────────────────────────────────
  const handleSetSharing = (id: number, visibility: 'common' | 'personal' | 'shared', recipientIds: number[]) =>
    setPackingItemSharing(tripId, id, visibility, recipientIds);
  const handleCloneItem = (id: number) => clonePackingItem(tripId, id);
  const handleJoinItem = (id: number, userId?: number) => addPackingContributor(tripId, id, userId);
  const handleLeaveItem = (id: number, userId: number) => removePackingContributor(tripId, id, userId);
  // A whole list at once (#2961), through the same per-item write as above.
  const categorySharing = usePackingCategorySharing({
    tripId,
    items,
    view,
    defaultCategory: t('packing.defaultCategory'),
    currentUserId,
    setPackingItemSharing,
    t,
    toast,
  });

  return {
    view,
    setView,
    currentUserId,
    rosterState,
    hasCompanions,
    // Fork-only: an unresolved roster is loading, never proof of a solo trip.
    membersLoading: rosterState === 'loading',
    handleSetSharing,
    handleCloneItem,
    handleJoinItem,
    handleLeaveItem,
    categorySharing,
    tripId,
    items,
    inlineHeader,
    t,
    canEdit,
    isAdmin,
    font,
    reorderPackingItems,
    filter,
    setFilter,
    sort,
    setSort,
    addingCategory,
    setAddingCategory,
    newCatName,
    setNewCatName,
    tripMembers,
    categoryAssignees,
    handleSetAssignees,
    allCategories,
    gruppiert,
    abgehakt,
    fortschritt,
    viewTotal,
    moveCategory,
    handleAddItemToCategory,
    handleAddNewCategory,
    handleRenameCategory,
    handleDeleteCategory,
    handleDeleteItem,
    handleClearChecked,
    bagTrackingEnabled,
    bags,
    unassignedWeightGrams,
    serverWeightsFresh,
    newBagName,
    setNewBagName,
    showAddBag,
    setShowAddBag,
    showBagModal,
    setShowBagModal,
    handleCreateBag,
    handleCreateBagByName,
    handleDeleteBag,
    handleUpdateBag,
    handleSetBagMembers,
    availableTemplates,
    showTemplateDropdown,
    setShowTemplateDropdown,
    applyingTemplate,
    showSaveTemplate,
    setShowSaveTemplate,
    saveTemplateName,
    setSaveTemplateName,
    handleOpenSaveTemplate,
    handleCancelSaveTemplate,
    saveTemplateScope,
    showImportModal,
    setShowImportModal,
    importText,
    setImportText,
    csvInputRef,
    templateDropdownRef,
    handleApplyTemplate,
    handleSaveAsTemplate,
    parseImportLines,
    handleBulkImport,
    handleCsvFile,
  };
}

export type PackingState = ReturnType<typeof usePackingList>;
