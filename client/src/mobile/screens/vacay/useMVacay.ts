import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { useToast } from '../../../components/shared/Toast';
import {
  companyHolidayColor,
  isObsidianHolidayNote,
  isPlanFullError,
  MANUAL_COMPANY_HOLIDAY_COLOR,
  OBSIDIAN_HOLIDAY_STYLES,
  vacationPlanLabel,
} from '../../../components/Vacay/obsidianHolidays';
import {
  useDefaultVacayPerson,
  useVacayCalendarLogic,
  vacayWindowShape,
  type VacayMode,
} from '../../../components/Vacay/useVacayCalendarLogic';
import { useVacayShareActions } from '../../../components/Vacay/useVacayShareActions';
import { useTranslation } from '../../../i18n';
import { useVacay } from '../../../pages/vacay/useVacay';
import { useAuthStore } from '../../../store/authStore';
import { useVacayStore } from '../../../store/vacayStore';
import { localDateStr } from '../../../vacay/monthGrid';
import { currentPeriodYear, inGridWindow, windowMonths } from '../../../vacay/yearWindow';
import { FALLBACK_PERSON_COLOR, type DayVisualContext } from './vacayDayModel';

/** The full name of a month in the user's language ("März"). */
function longMonthName(locale: string, m: { year: number; month: number }): string {
  return new Intl.DateTimeFormat(locale, { month: 'long' }).format(new Date(m.year, m.month, 1));
}

export type MVacayMode = VacayMode;
export type MVacaySheet = 'invite' | 'settings' | 'share' | 'people' | 'legend' | null;

/**
 * Screen state of the mobile Vacay experience. Data loading, WebSocket sync
 * and the per-year reloads come from the shared useVacay() page hook; this
 * hook adds the phone-only UI state (month, log mode, sheets) plus the derived per-day render context.
 */
export function useMVacay() {
  const { locale } = useTranslation();
  const navigate = useNavigate();
  const {
    years,
    selectedYear,
    setSelectedYear,
    loading,
    incomingInvites,
    acceptInvite,
    declineInvite,
    plan,
    legendMarks,
    handleAddNextYear,
    handleAddPrevYear,
  } = useVacay();
  const {
    stats,
    users,
    holidays,
    selectedUserId,
    setSelectedUserId,
    isFused,
    updateVacationDays,
    incomingShares,
    yearSettings,
  } = useVacayStore();
  const currentUser = useAuthStore((s) => s.user);

  // Index into the window's twelve months (#737), not a calendar month — with a
  // fiscal year starting in July, slot 0 is July and slot 11 is the following June.
  const [monthSlot, setMonthSlot] = useState(0);
  // Log mode plus the half-day (#552) and comp/flex (#1074) tap modifiers, the
  // per-day maps and the trip-overlap dots come from the shared calendar logic.
  const {
    mode,
    setMode,
    halfDay,
    setHalfDay,
    compDay,
    setCompDay,
    tripDates,
    entryMap,
    sharedMap,
    companyHolidaySet,
    companyHalfSet,
    blockWeekends,
    weekendDays,
    companyHolidaysEnabled,
    logDay,
  } = useVacayCalendarLogic({ selectedYear, plan });
  const [sheet, setSheet] = useState<MVacaySheet>(null);

  // The leave-year window's shape as a primitive. loadAll() hands back a fresh
  // (deep-equal) settings object every refresh, so effects key on this instead of
  // the object and stop re-firing when nothing about the window actually changed.
  const windowShape = vacayWindowShape(yearSettings);
  const toast = useToast();
  const { t } = useTranslation();

  // Default the active person to the current user (same as the persons panel).
  useDefaultVacayPerson();

  const holidaysEnabled = plan?.holidays_enabled === true;
  const weekStart = plan?.week_start ?? 1;

  const todayStr = useMemo(() => {
    const d = new Date();
    return localDateStr(d.getFullYear(), d.getMonth(), d.getDate());
  }, []);

  // Fork-only: company holidays carry a distinct colour per note (PTO, 公共假期,
  // 病假), the same palette the desktop calendar and the legend use.
  const companyHolidays = useVacayStore((s) => s.companyHolidays);
  const companyHolidayColorMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const h of companyHolidays) map.set(h.date, companyHolidayColor(h.note));
    return map;
  }, [companyHolidays]);
  const companyHolidayLegend = useMemo(() => {
    const categories: { key: string; color: string; labelKey: string }[] = (
      Object.keys(OBSIDIAN_HOLIDAY_STYLES) as (keyof typeof OBSIDIAN_HOLIDAY_STYLES)[]
    )
      .filter((note) => companyHolidays.some((h) => h.note === note))
      .map((note) => ({
        key: note as string,
        color: OBSIDIAN_HOLIDAY_STYLES[note].color,
        labelKey: OBSIDIAN_HOLIDAY_STYLES[note].labelKey,
      }));
    if (companyHolidays.some((h) => !isObsidianHolidayNote(h.note))) {
      categories.push({ key: 'manual', color: MANUAL_COMPANY_HOLIDAY_COLOR, labelKey: 'mobileVacay.companyLegend' });
    }
    return categories;
  }, [companyHolidays]);

  const dayCtx = useMemo<DayVisualContext>(
    () => ({
      todayStr,
      entryMap,
      companyHolidaySet,
      companyHalfSet,
      companyHolidaysEnabled,
      holidays,
      blockWeekends,
      weekendDays,
      sharedMap,
      companyHolidayColorMap,
    }),
    [
      todayStr,
      entryMap,
      companyHolidaySet,
      companyHalfSet,
      companyHolidaysEnabled,
      holidays,
      blockWeekends,
      weekendDays,
      sharedMap,
      companyHolidayColorMap,
    ]
  );

  // The twelve months the window spans, in display order — Jan–Dec for a calendar
  // year, Jul–Jun for a fiscal one starting in July (#737).
  const months = useMemo(() => windowMonths(selectedYear, yearSettings), [selectedYear, yearSettings]);
  const activeMonth = months[monthSlot] ?? months[0];

  // Land on the month the user is actually in. Keyed on the window *shape*, not on
  // the settings object: loadAll() replaces that object with a deep-equal copy on
  // every refresh, and re-running here would throw away the month the user picked.
  useEffect(() => {
    const now = new Date();
    const idx = windowMonths(currentPeriodYear(yearSettings, now), yearSettings).findIndex(
      (m) => m.year === now.getFullYear() && m.month === now.getMonth()
    );
    setMonthSlot(idx >= 0 ? idx : 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [windowShape]);

  const monthNamesShort = useMemo(() => {
    const fmt = new Intl.DateTimeFormat(locale, { month: 'short' });
    return months.map(({ year, month }) => fmt.format(new Date(year, month, 1)));
  }, [locale, months]);

  const monthNameLong = useMemo(() => longMonthName(locale, activeMonth), [locale, activeMonth]);

  // The pager also draws the neighbouring months.
  const monthNameLongFor = useCallback(
    (slot: number) => longMonthName(locale, months[slot] ?? months[0]),
    [locale, months]
  );

  const selectedUser = users.find((u) => u.id === selectedUserId);
  const selectedColor = selectedUser?.color || FALLBACK_PERSON_COLOR;
  const selectedStat = stats.find((s) => s.user_id === selectedUserId);
  // Fork parity with the desktop year header: the plan's days planned so far,
  // and the annual allowance once the year row is known ("2", "2/25").
  const vacationPlan = vacationPlanLabel(
    companyHolidays,
    stats.find((s) => s.user_id === currentUser?.id)?.total_available
  );

  // Shared-chip tap: the optimistic hide toggle rolls back on server errors —
  // tell the user instead of letting the chip snap back silently.
  const { toggleHidden: toggleShareHidden } = useVacayShareActions();

  // Fusion: logging for each other — any fused member is selectable.
  const selectPerson = useCallback(
    (id: number) => {
      if (isFused || id === currentUser?.id) {
        setSelectedUserId(id);
        setMode('vacation');
      }
    },
    [isFused, currentUser?.id, setSelectedUserId, setMode]
  );

  // Entitlement stepper: never below what is already used this year
  // (carried-over days cover the difference when used > entitlement).
  const allowInc = useCallback(() => {
    if (!selectedStat || !selectedUserId) return;
    updateVacationDays(selectedYear, Math.min(365, selectedStat.vacation_days + 1), selectedUserId);
  }, [selectedStat, selectedUserId, selectedYear, updateVacationDays]);

  const allowDec = useCallback(() => {
    if (!selectedStat || !selectedUserId) return;
    const min = Math.max(0, selectedStat.used - selectedStat.carried_over);
    if (selectedStat.vacation_days > min) {
      updateVacationDays(selectedYear, selectedStat.vacation_days - 1, selectedUserId);
    }
  }, [selectedStat, selectedUserId, selectedYear, updateVacationDays]);

  // Year switcher; stepping past the newest/oldest plan creates that year.
  const prevYear = useCallback(async () => {
    const idx = years.indexOf(selectedYear);
    if (idx > 0) setSelectedYear(years[idx - 1]);
    else {
      await handleAddPrevYear();
      setSelectedYear(selectedYear - 1);
    }
  }, [years, selectedYear, setSelectedYear, handleAddPrevYear]);

  const nextYear = useCallback(async () => {
    const idx = years.indexOf(selectedYear);
    if (idx >= 0 && idx < years.length - 1) setSelectedYear(years[idx + 1]);
    else {
      await handleAddNextYear();
      setSelectedYear(selectedYear + 1);
    }
  }, [years, selectedYear, setSelectedYear, handleAddNextYear]);

  // Wrapping happens on the slot, so a shifted window rolls Dec → Jan inside the
  // period instead of jumping back to January of the calendar year.
  const prevMonth = useCallback(() => setMonthSlot((s) => (s + 11) % 12), []);
  const nextMonth = useCallback(() => setMonthSlot((s) => (s + 1) % 12), []);
  const goToToday = useCallback(() => {
    const now = new Date();
    const activeYear = currentPeriodYear(yearSettings, now);
    const date = localDateStr(now.getFullYear(), now.getMonth(), now.getDate());
    // A shifted period can end partway through a month shown in the next grid.
    const year = inGridWindow(date, activeYear, yearSettings) ? activeYear : activeYear + 1;
    const slot = windowMonths(year, yearSettings).findIndex(
      (m) => m.year === now.getFullYear() && m.month === now.getMonth()
    );
    if (slot < 0) return;
    setSelectedYear(year);
    setMonthSlot(slot);
  }, [setSelectedYear, yearSettings]);
  const goBack = useCallback(() => navigate('/dashboard'), [navigate]);

  const tripDotColor = users.find((u) => u.id === currentUser?.id)?.color || 'var(--m-st-info)';

  // Fork-only: a refused whole day (the leave plan is at its annual allowance)
  // gets its own message instead of a silent failure.
  const logDaySafe = useCallback(
    async (dateStr: string) => {
      try {
        await logDay(dateStr);
      } catch (err) {
        if (isPlanFullError(err)) {
          toast.error(t('vacay.planFull'));
          return;
        }
        throw err;
      }
    },
    [logDay, toast, t]
  );

  return {
    loading,
    plan,
    selectedYear,
    monthNameLongFor,
    users,
    isFused,
    currentUser,
    incomingInvites,
    acceptInvite,
    declineInvite,
    incomingShares,
    toggleShareHidden,
    months,
    monthSlot,
    activeMonth,
    isShiftedYear: yearSettings.year_type !== 'calendar',
    mode,
    halfDay,
    setHalfDay,
    compDay,
    setCompDay,
    sheet,
    setSheet,
    setMode,
    setMonthSlot,
    tripDates,
    tripDotColor,
    legendMarks,
    blockWeekends,
    companyHolidaysEnabled,
    holidaysEnabled,
    weekStart,
    weekendDays,
    companyHolidayLegend,
    dayCtx,
    monthNamesShort,
    monthNameLong,
    selectedUser,
    selectedColor,
    selectedStat,
    vacationPlan,
    selectedUserId,
    selectPerson,
    handleDayTap: logDaySafe,
    allowInc,
    allowDec,
    prevYear,
    nextYear,
    prevMonth,
    nextMonth,
    goToToday,
    goBack,
  };
}
