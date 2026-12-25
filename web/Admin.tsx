import {
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Copy,
  ExternalLink,
  Link2,
  Plus,
  RefreshCw,
  Settings2,
  Users,
  X,
} from 'lucide-react';
import { DateTime, IANAZone } from 'luxon';
import { useEffect, useState, type FormEvent } from 'react';
import type { Attendee, Calendar, Dashboard, Rule, Settings, User } from '../shared/types';
import { api } from './api';
import './admin.css';

const weekdays = ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота', 'Воскресенье'];
const shortDays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const slotMinutes = 60;
const zones = [...new Set(['UTC', 'Europe/Moscow', ...(Intl.supportedValuesOf?.('timeZone') ?? [])])];
type AdminData = Omit<Dashboard, 'calendar'> & { calendar: Calendar | null };

const asDate = (iso: string, zone: string) => DateTime.fromISO(iso, { zone }).setLocale('ru');
const minutes = (time: string) => {
  const [hours, mins] = time.split(':').map(Number);
  return hours * slotMinutes + mins;
};
const timeFromMinutes = (time: number) =>
  `${String(Math.floor(time / 60)).padStart(2, '0')}:${String(time % 60).padStart(2, '0')}`;
const zonedToday = (zone: string) => DateTime.now().setZone(zone).startOf('day');
const errorText = (error: unknown) =>
  error instanceof Error ? error.message : 'Произошла ошибка. Попробуйте ещё раз.';

function defaultSettings(): Settings {
  return {
    business: '',
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Moscow',
    capacity: 1,
    rules: weekdays.slice(0, 5).map((_, index) => ({ day: index + 1, from: '09:00', to: '17:00' })),
    daysOff: [],
    version: 0,
  };
}

function TimeField({
  time,
  label,
  end,
  onChange,
}: {
  time: string;
  label: string;
  end?: boolean;
  onChange: (time: string) => void;
}) {
  return (
    <div className="admin-time-input">
      <input
        type="time"
        aria-label={label}
        value={time === '24:00' ? '00:00' : time}
        required
        onChange={(event) => onChange(end && event.target.value === '00:00' ? '24:00' : event.target.value)}
      />
      {time === '24:00' && <small>До конца дня</small>}
    </div>
  );
}

function ScheduleSettings({
  user,
  calendar,
  saving,
  onSave,
  onCancel,
}: {
  user: User;
  calendar: Calendar | null;
  saving: boolean;
  onSave: (settings: Settings) => Promise<void>;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<Settings>(() => {
    if (!calendar) return defaultSettings();
    const { business, zone, capacity, rules, daysOff, version } = calendar;
    return { business, zone, capacity, rules, daysOff, version };
  });
  const [exception, setException] = useState('');
  const [error, setError] = useState('');
  const [group, setGroup] = useState((calendar?.capacity ?? 1) > 1);
  const [copyNotice, setCopyNotice] = useState('');
  const activeDays = Array.from(new Set(draft.rules.map((rule) => rule.day))).sort((a, b) => a - b);
  const zoneValid = IANAZone.isValidZone(draft.zone);
  const startDate = zoneValid ? (zonedToday(draft.zone).toISODate() ?? '') : '';

  function toggleDay(day: number) {
    setCopyNotice('');
    setDraft((current) => ({
      ...current,
      rules: current.rules.some((rule) => rule.day === day)
        ? current.rules.filter((rule) => rule.day !== day)
        : [...current.rules, { day, from: '09:00', to: '17:00' }],
    }));
  }

  function updateRule(index: number, fields: Partial<Rule>) {
    setCopyNotice('');
    setDraft((current) => ({
      ...current,
      rules: current.rules.map((rule, position) => (position === index ? { ...rule, ...fields } : rule)),
    }));
  }

  function addWindow(day: number) {
    const sameDay = draft.rules.filter((rule) => rule.day === day);
    const latest = Math.max(...sameDay.map((rule) => minutes(rule.to)));
    const earliest = Math.min(...sameDay.map((rule) => minutes(rule.from)));
    const start = latest <= 23 * 60 ? latest : Math.max(0, earliest - 120);
    setCopyNotice('');
    setDraft((current) => ({
      ...current,
      rules: [
        ...current.rules,
        { day, from: timeFromMinutes(start), to: timeFromMinutes(Math.min(start + 120, 24 * 60)) },
      ],
    }));
  }

  function copyHours() {
    const firstDay = activeDays[0];
    const firstDayRules = draft.rules.filter((rule) => rule.day === firstDay);
    setDraft((current) => ({
      ...current,
      rules: activeDays.flatMap((day) => firstDayRules.map((rule) => ({ ...rule, day }))),
    }));
    setCopyNotice('Интервалы скопированы. Сохраните расписание, чтобы применить изменения.');
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    const rules = [...draft.rules].sort((a, b) => a.day - b.day || a.from.localeCompare(b.from));
    if (!rules.length) {
      setError('Выберите хотя бы один рабочий день.');
      return;
    }
    if (!zoneValid) {
      setError('Укажите часовой пояс в формате IANA, например Europe/Moscow.');
      return;
    }
    for (const [index, rule] of rules.entries()) {
      if (minutes(rule.to) - minutes(rule.from) < slotMinutes) {
        setError(`${weekdays[rule.day - 1]}: интервал должен длиться не менее 60 минут.`);
        return;
      }
      const prior = rules[index - 1];
      if (prior?.day === rule.day && prior.to > rule.from) {
        setError(`${weekdays[rule.day - 1]}: рабочие интервалы пересекаются.`);
        return;
      }
    }
    try {
      await onSave({
        ...draft,
        business: draft.business.trim(),
        capacity: group ? draft.capacity : 1,
        rules,
      });
    } catch (failure) {
      setError(errorText(failure));
    }
  }

  const previewDay = activeDays[0];
  const previewRules = draft.rules
    .filter((rule) => rule.day === previewDay)
    .sort((a, b) => a.from.localeCompare(b.from));
  const sampleSlots = previewRules.flatMap((rule) => {
    const start = minutes(rule.from);
    const count = Math.max(0, Math.floor((minutes(rule.to) - start) / slotMinutes));
    return Array.from({ length: count }, (_, index) => timeFromMinutes(start + index * slotMinutes));
  });

  return (
    <>
      <header className="admin-heading">
        <div>
          <p className="eyebrow">Для бизнеса</p>
          <h1>{calendar ? 'Настройки расписания' : 'Настройте онлайн-запись'}</h1>
          <p className="muted">
            {calendar
              ? 'Изменения появятся в календаре по вашей публичной ссылке.'
              : 'Выберите рабочее время и получите ссылку для клиентов.'}
          </p>
        </div>
        {calendar && (
          <button type="button" className="btn secondary" onClick={onCancel}>
            <ChevronLeft size={17} /> К расписанию
          </button>
        )}
      </header>
      <div className="admin-settings-layout">
        <form className="admin-settings-form" onSubmit={submit}>
          <section className="card admin-section" aria-labelledby="admin-calendar-name">
            <h2 id="admin-calendar-name">Календарь</h2>
            <div className="admin-field-pair">
              <label className="field">
                <span>
                  Название бизнеса <small className="muted admin-optional">(необязательно)</small>
                </span>
                <input
                  value={draft.business}
                  onChange={(event) => setDraft({ ...draft, business: event.target.value })}
                  placeholder={`${user.firstName} ${user.lastName}`}
                  maxLength={100}
                />
              </label>
              <label className="field">
                Часовой пояс
                <input
                  required
                  maxLength={100}
                  value={draft.zone}
                  readOnly={!!calendar}
                  list={calendar ? undefined : 'admin-time-zones'}
                  onChange={(event) => setDraft({ ...draft, zone: event.target.value })}
                  aria-describedby="admin-zone-note"
                />
                {!calendar && (
                  <datalist id="admin-time-zones">
                    {zones.map((zone) => (
                      <option key={zone} value={zone} />
                    ))}
                  </datalist>
                )}
              </label>
            </div>
            <p id="admin-zone-note" className="muted admin-note">
              {calendar
                ? 'Часовой пояс привязан к календарю.'
                : 'Укажите часовой пояс, в котором вы принимаете клиентов.'}
            </p>
          </section>

          <section className="card admin-section" aria-labelledby="admin-hours-name">
            <div className="admin-section-title">
              <h2 id="admin-hours-name">Рабочее время</h2>
              <span className="admin-tag">
                <Clock3 size={14} /> 60 минут
              </span>
            </div>
            <div className="admin-weekdays" role="group" aria-label="Рабочие дни">
              {shortDays.map((label, index) => (
                <button
                  key={label}
                  type="button"
                  title={weekdays[index]}
                  aria-label={weekdays[index]}
                  aria-pressed={activeDays.includes(index + 1)}
                  onClick={() => toggleDay(index + 1)}
                >
                  {label}
                </button>
              ))}
            </div>
            {activeDays.length > 1 && (
              <div className="admin-copy-hours">
                <button type="button" className="admin-text-button" onClick={copyHours}>
                  <Copy size={15} /> Применить ко всем рабочим дням
                </button>
                <p className="muted" key={copyNotice}>
                  {copyNotice ||
                    `Интервалы первого рабочего дня (${weekdays[activeDays[0] - 1].toLowerCase()}) заменят интервалы остальных дней.`}
                </p>
                <span className="admin-sr-only" role="status">
                  {copyNotice}
                </span>
              </div>
            )}
            <div className="admin-hour-list">
              {activeDays.map((day) => (
                <div className="admin-hour-day" key={day}>
                  <strong>{weekdays[day - 1]}</strong>
                  <div className="admin-hour-windows">
                    {draft.rules.map(
                      (rule, index) =>
                        rule.day === day && (
                          <div className="admin-hour-window" key={index}>
                            <TimeField
                              time={rule.from}
                              label={`${weekdays[day - 1]}, начало`}
                              onChange={(time) => updateRule(index, { from: time })}
                            />
                            <span className="muted" aria-hidden="true">
                              –
                            </span>
                            <TimeField
                              time={rule.to}
                              label={`${weekdays[day - 1]}, конец`}
                              end
                              onChange={(time) => updateRule(index, { to: time })}
                            />
                            <button
                              type="button"
                              className="admin-icon-button"
                              title="Удалить интервал"
                              aria-label={`Удалить интервал ${rule.from} – ${rule.to}`}
                              onClick={() => {
                                setCopyNotice('');
                                setDraft({
                                  ...draft,
                                  rules: draft.rules.filter((_, position) => index !== position),
                                });
                              }}
                            >
                              <X size={16} />
                            </button>
                          </div>
                        ),
                    )}
                    <button type="button" className="admin-text-button" onClick={() => addWindow(day)}>
                      <Plus size={15} /> Добавить интервал
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="card admin-section" aria-labelledby="admin-format-name">
            <h2 id="admin-format-name">Формат записи</h2>
            <div className="admin-format-options" role="group" aria-label="Формат записи">
              <button type="button" aria-pressed={!group} onClick={() => setGroup(false)}>
                <strong>Индивидуальный</strong>
                <span>Один клиент на время</span>
              </button>
              <button
                type="button"
                aria-pressed={group}
                onClick={() => {
                  if (group) return;
                  setGroup(true);
                  if (!Number.isInteger(draft.capacity) || draft.capacity < 2)
                    setDraft({ ...draft, capacity: 2 });
                }}
              >
                <strong>Групповой</strong>
                <span>Несколько клиентов на время</span>
              </button>
            </div>
            {group && (
              <label className="field admin-capacity">
                Максимум участников
                <input
                  type="number"
                  min={2}
                  max={100}
                  required
                  value={Number.isNaN(draft.capacity) ? '' : draft.capacity}
                  onChange={(event) => setDraft({ ...draft, capacity: event.target.valueAsNumber })}
                />
              </label>
            )}
            {calendar && (group ? draft.capacity : 1) < calendar.capacity && (
              <p className="muted admin-note">
                При снижении лимита все записи сохранятся. Новые места появятся, когда число участников станет
                меньше нового лимита.
              </p>
            )}
          </section>

          <details
            className="card admin-section admin-exceptions"
            open={draft.daysOff.length ? true : undefined}
          >
            <summary>
              Выходные даты
              {draft.daysOff.length > 0 && <span className="admin-tag">{draft.daysOff.length}</span>}
            </summary>
            <p className="muted admin-note">
              Выходная дата закрывает новые записи на весь день. Подтверждённые записи на эту дату
              сохраняются.
            </p>
            <div className="admin-exception-input">
              <input
                type="date"
                aria-label="Выходная дата"
                value={exception}
                min={startDate}
                onChange={(event) => setException(event.target.value)}
              />
              <button
                type="button"
                className="btn secondary"
                disabled={!exception || exception < startDate || draft.daysOff.includes(exception)}
                onClick={() => {
                  setDraft({ ...draft, daysOff: [...draft.daysOff, exception].sort() });
                  setException('');
                }}
              >
                <Plus size={16} /> Добавить дату
              </button>
            </div>
            {!!draft.daysOff.length && (
              <div className="admin-exception-list">
                {draft.daysOff.map((date) => (
                  <span key={date} className="admin-tag">
                    {asDate(date, zoneValid ? draft.zone : 'UTC').toFormat('d MMM yyyy')}
                    <button
                      type="button"
                      className="admin-icon-button"
                      aria-label={`Удалить дату ${date}`}
                      onClick={() =>
                        setDraft({ ...draft, daysOff: draft.daysOff.filter((item) => item !== date) })
                      }
                    >
                      <X size={14} />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </details>
          {calendar && (
            <p className="muted admin-note">
              Изменения рабочих дней и времени действуют на новые записи. Ранее созданные записи останутся в
              кабинете.
            </p>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button aria-busy={saving} className="btn admin-save" type="submit" disabled={saving}>
            {saving ? 'Сохраняем…' : 'Сохранить расписание'}
          </button>
        </form>
        <aside className="card admin-section admin-preview" aria-label="Предпросмотр">
          <span className="admin-feature-icon">
            <CalendarDays size={22} />
          </span>
          <p className="eyebrow">Предпросмотр</p>
          <h2>{draft.business.trim() || `${user.firstName} ${user.lastName}`}</h2>
          <p className="muted">
            {previewDay ? `${weekdays[previewDay - 1]} · 60 минут` : 'Выберите рабочий день'}
          </p>
          {sampleSlots.length > 0 && (
            <div key={sampleSlots.join(',')} className="admin-preview-slots">
              {sampleSlots.slice(0, 6).map((time, index) => (
                <span key={index}>{time}</span>
              ))}
              {sampleSlots.length > 6 && <span>+{sampleSlots.length - 6}</span>}
            </div>
          )}
          <p key={String(group) + draft.capacity} className="admin-preview-footnote muted">
            <Users size={16} />{' '}
            {group
              ? `Групповая запись${draft.capacity >= 2 ? ` · до ${draft.capacity} чел.` : ''}`
              : 'Индивидуальная запись'}
          </p>
        </aside>
      </div>
    </>
  );
}

const deliveryLabels: Record<Attendee['delivery'], string> = {
  pending: 'В очереди',
  sending: 'Отправляется',
  sent: 'Доставлен',
  failed: 'Ошибка',
};

function ClientRow({ attendee, zone }: { attendee: Attendee; zone: string }) {
  const time = asDate(attendee.start, zone);
  return (
    <li className="admin-client">
      <div>
        <strong>
          {attendee.client.firstName} {attendee.client.lastName}
        </strong>
        <a href={`tel:${attendee.client.phone}`}>{attendee.client.phone}</a>
      </div>
      <span className="admin-booking-time">{time.toFormat('d MMM, HH:mm')}</span>
      <div className="admin-client-status">
        {attendee.cancelledAt && <span className="admin-tag admin-tag-cancelled">Отменена</span>}
        <span key={attendee.delivery} className={`admin-tag admin-delivery-${attendee.delivery}`}>
          Webhook · {deliveryLabels[attendee.delivery]}
        </span>
        <small className="muted">Попыток: {attendee.attempts}</small>
      </div>
    </li>
  );
}

function CalendarDashboard({
  calendar,
  slots,
  attendees,
  refreshing,
  onRefresh,
  onEdit,
}: Dashboard & {
  refreshing: boolean;
  onRefresh: () => void;
  onEdit: () => void;
}) {
  const [selectedDay, setSelectedDay] = useState(
    () => asDate(slots[0]?.start ?? new Date().toISOString(), calendar.zone).toISODate() ?? '',
  );
  const [copyStatus, setCopyStatus] = useState('Копировать');
  const today = zonedToday(calendar.zone);
  const selectedDate = asDate(selectedDay, calendar.zone);
  const calendarDays = Array.from({ length: 30 }, (_, index) => today.plus({ days: index }));
  const daySlots = slots.filter((slot) => asDate(slot.start, calendar.zone).toISODate() === selectedDay);
  const dayClients = attendees.filter(
    (attendee) => asDate(attendee.start, calendar.zone).toISODate() === selectedDay,
  );
  const previousClients = attendees.filter(
    (attendee) => asDate(attendee.start, calendar.zone).toISODate() !== selectedDay,
  );
  const shareUrl = `${window.location.origin}/c/${calendar.slug}`;

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopyStatus('Скопировано');
    } catch {
      document.querySelector<HTMLInputElement>('#admin-share-link')?.select();
      setCopyStatus('Скопируйте вручную');
    }
  }

  function moveDay(direction: number) {
    const next = selectedDate.plus({ days: direction }).toISODate();
    if (next) setSelectedDay(next);
  }

  return (
    <>
      <header className="admin-heading">
        <div>
          <p className="eyebrow">Для бизнеса</p>
          <h1>{calendar.title}</h1>
          <p className="muted">Управляйте расписанием и просматривайте записи клиентов.</p>
        </div>
        <button type="button" className="btn secondary" onClick={onEdit}>
          <Settings2 size={17} /> Настройки
        </button>
      </header>

      <section className="card admin-share" aria-labelledby="admin-share-heading">
        <span className="admin-feature-icon">
          <Link2 size={22} />
        </span>
        <div className="admin-share-info">
          <h2 id="admin-share-heading">Ссылка для записи</h2>
          <input
            className="admin-share-input"
            id="admin-share-link"
            aria-label="Ссылка для записи"
            value={shareUrl}
            readOnly
          />
        </div>
        <div className="admin-share-actions">
          <button type="button" className="btn secondary" onClick={copyLink}>
            {copyStatus === 'Скопировано' ? <Check size={16} /> : <Copy size={16} />} {copyStatus}
          </button>
          <a className="btn" href={shareUrl} target="_blank" rel="noreferrer">
            Открыть <ExternalLink size={16} />
          </a>
        </div>
      </section>

      <div className="admin-dashboard-layout">
        <section className="card admin-section admin-agenda" aria-labelledby="admin-schedule-heading">
          <div className="admin-section-title admin-agenda-heading">
            <div>
              <h2 id="admin-schedule-heading">Расписание</h2>
              <p className="muted">{calendar.zone} · 60 минут</p>
            </div>
            <button
              type="button"
              className="admin-icon-button"
              onClick={onRefresh}
              disabled={refreshing}
              title="Обновить"
              aria-label="Обновить расписание и записи"
            >
              <RefreshCw size={18} className={refreshing ? 'admin-spinning' : undefined} />
            </button>
          </div>
          <div className="admin-day-nav">
            <button
              type="button"
              className="admin-icon-button"
              aria-label="Предыдущий день"
              disabled={selectedDate <= today}
              onClick={() => moveDay(-1)}
            >
              <ChevronLeft size={18} />
            </button>
            <select
              aria-label="Дата расписания"
              value={selectedDay}
              onChange={(event) => setSelectedDay(event.target.value)}
            >
              {calendarDays.map((date) => (
                <option key={date.toISODate()} value={date.toISODate() ?? ''}>
                  {date.setLocale('ru').toFormat('ccc, d MMMM')}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="admin-icon-button"
              aria-label="Следующий день"
              disabled={selectedDate >= today.plus({ days: 29 })}
              onClick={() => moveDay(1)}
            >
              <ChevronRight size={18} />
            </button>
          </div>
          {daySlots.length ? (
            <ul key={selectedDay} className="admin-slot-list">
              {daySlots.map((slot) => (
                <li key={slot.start}>
                  <strong>{asDate(slot.start, calendar.zone).toFormat('HH:mm')}</strong>
                  <span className={`admin-tag ${slot.free ? 'admin-slot-free' : 'admin-tag-cancelled'}`}>
                    {slot.free ? `Свободно ${slot.free} из ${slot.capacity}` : 'Мест нет'}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p key={selectedDay} className="admin-empty muted">
              На этот день нет времени для записи.
            </p>
          )}
        </section>
        <section className="card admin-section" aria-labelledby="admin-bookings-heading">
          <div className="admin-section-title admin-agenda-heading">
            <div>
              <h2 id="admin-bookings-heading">Записи клиентов</h2>
              <p className="muted" key={selectedDay}>
                {selectedDate.toFormat('d MMMM')}
              </p>
            </div>
            <span className="admin-tag">{dayClients.filter((attendee) => !attendee.cancelledAt).length}</span>
          </div>
          {dayClients.length ? (
            <ul key={selectedDay} className="admin-client-list">
              {dayClients.map((attendee) => (
                <ClientRow key={attendee.id} attendee={attendee} zone={calendar.zone} />
              ))}
            </ul>
          ) : (
            <p key={selectedDay} className="admin-empty muted">
              На выбранный день записей пока нет.
            </p>
          )}
          {previousClients.length > 0 && (
            <details className="admin-other-bookings">
              <summary>
                Записи на другие даты <span className="admin-tag">{previousClients.length}</span>
              </summary>
              <ul className="admin-client-list">
                {previousClients.map((attendee) => (
                  <ClientRow key={attendee.id} attendee={attendee} zone={calendar.zone} />
                ))}
              </ul>
            </details>
          )}
        </section>
      </div>
    </>
  );
}

export default function Admin({ user }: { user: User }) {
  const [data, setData] = useState<AdminData | null>(null);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const hasPendingDelivery = data?.attendees.some(
    (attendee) => attendee.delivery === 'pending' || attendee.delivery === 'sending',
  );

  async function load(fallback?: Calendar) {
    setLoading(true);
    setError('');
    try {
      setData(await api<AdminData>('/admin'));
    } catch (failure) {
      setError(errorText(failure));
      if (fallback) {
        setData((previous) => ({ calendar: fallback, slots: [], attendees: previous?.attendees ?? [] }));
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [user.id]);

  useEffect(() => {
    if (!hasPendingDelivery || editing || loading || saving) return;
    let cancelled = false;
    let timer: number;
    async function refresh() {
      try {
        const dashboard = await api<AdminData>('/admin');
        if (!cancelled) setData(dashboard);
      } catch {
        // Brief connection errors can clear before the next background check.
      } finally {
        if (!cancelled) timer = window.setTimeout(refresh, 4000);
      }
    }
    timer = window.setTimeout(refresh, 4000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [hasPendingDelivery, editing, loading, saving, user.id]);

  async function save(settings: Settings) {
    setSaving(true);
    try {
      const calendar = await api<Calendar>('/admin/calendar', {
        method: 'PUT',
        body: JSON.stringify(settings),
      });
      await load(calendar);
      setEditing(false);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="admin-page">
      {error && (
        <div className="admin-global-error">
          <p className="error" role="alert">
            {error}
          </p>
          <button type="button" disabled={loading} className="btn secondary" onClick={() => void load()}>
            Повторить
          </button>
        </div>
      )}
      {!data && loading && (
        <p className="muted" role="status">
          Загружаем расписание…
        </p>
      )}
      {data &&
        (editing || !data.calendar ? (
          <ScheduleSettings
            user={user}
            calendar={data.calendar}
            saving={saving}
            onSave={save}
            onCancel={() => setEditing(false)}
          />
        ) : (
          <CalendarDashboard
            calendar={data.calendar}
            slots={data.slots}
            attendees={data.attendees}
            refreshing={loading}
            onRefresh={() => void load()}
            onEdit={() => setEditing(true)}
          />
        ))}
    </div>
  );
}
