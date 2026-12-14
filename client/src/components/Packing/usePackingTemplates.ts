import { useEffect, useState } from 'react';

import { packingApi } from '../../api/client';
import { useTripStore } from '../../store/tripStore';
import type { PackingView } from './packingListModel';

type Translate = (key: string, params?: Record<string, string | number>) => string;
interface Toaster {
  success: (message: string) => void;
  error: (message: string) => void;
}

export interface PackingTemplate {
  id: number;
  name: string;
  item_count: number;
}

/**
 * Packing templates for both packing lists: the trip's template list, applying
 * one into the list being looked at, and saving the trip's list as a new one.
 * Each surface closes its own menu, dropdown or field through `onApplied` and
 * `onSaved`, which run where the surface used to close it.
 */
export function usePackingTemplates({
  tripId,
  view,
  t,
  toast,
  onApplied,
  onSaved,
}: {
  tripId: number;
  view: PackingView;
  t: Translate;
  toast: Toaster;
  onApplied: () => void;
  onSaved: () => void;
}) {
  const [templates, setTemplates] = useState<PackingTemplate[]>([]);
  const [applyingTemplate, setApplyingTemplate] = useState(false);
  const [saveTemplateName, setSaveTemplateName] = useState('');

  useEffect(() => {
    packingApi
      .listTemplates(tripId)
      .then((d) => setTemplates(d.templates || []))
      .catch(() => {
        // Without the list there is simply nothing to apply.
      });
  }, [tripId]);

  const applyTemplate = async (templateId: number) => {
    setApplyingTemplate(true);
    try {
      // Land the items in the list the user is looking at: without the
      // visibility the API defaults to 'common' and they vanish from My list.
      const data = await packingApi.applyTemplate(tripId, templateId, view);
      useTripStore.setState((s) => ({ packingItems: [...s.packingItems, ...(data.items || [])] }));
      toast.success(t('packing.templateApplied', { count: data.count }));
      onApplied();
    } catch {
      toast.error(t('packing.templateError'));
    } finally {
      setApplyingTemplate(false);
    }
  };

  /**
   * Saves the list (or one category of it, the fork's scope tiers) as a template.
   * An existing name is refused by the server with 409 TEMPLATE_EXISTS; the
   * caller confirms and calls again with `overwrite`. Returns the saved name, or
   * null when nothing was written.
   */
  const saveAsTemplate = async (options?: {
    category?: string;
    visibility?: PackingView;
    overwrite?: boolean;
  }): Promise<string | null> => {
    const name = saveTemplateName.trim();
    if (!name) return null;
    try {
      if (options) await packingApi.saveAsTemplate(tripId, name, options);
      else await packingApi.saveAsTemplate(tripId, name);
      toast.success(t('packing.templateSaved'));
      setSaveTemplateName('');
      onSaved();
      packingApi
        .listTemplates(tripId)
        .then((d) => setTemplates(d.templates || []))
        .catch(() => {
          // The template is saved; the list catches up on the next load.
        });
      return name;
    } catch (error) {
      const response = (error as { response?: { status?: number; data?: { code?: string } } }).response;
      if (response?.status === 409 && response.data?.code === 'TEMPLATE_EXISTS') throw error;
      toast.error(t('common.error'));
      return null;
    }
  };

  return { templates, applyingTemplate, applyTemplate, saveTemplateName, setSaveTemplateName, saveAsTemplate };
}
