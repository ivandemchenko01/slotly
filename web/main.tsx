import { useState, useEffect, useRef, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { DateTime } from 'luxon';
import {
  LogOut,
  ArrowLeft,
  ArrowUpRight,
  CalendarPlus,
  Check,
  CircleAlert,
  Clock3,
  UsersRound,
  Globe2,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import type { User, PublicCalendar, Booking, Slot } from '../shared/types';
import { api, ApiError } from './api';
import Admin from './Admin';
import '@fontsource-variable/inter';
import '@fontsource/prata/400.css';
import './base.css';
import './studio.css';
import './motion.css';

type Identity = { user: User | null; setUser: (u: User) => void };
const asDate = (iso: string, zone: string) => DateTime.fromISO(iso, { zone }).setLocale('ru');
const stamp = (b: Pick<Booking, 'start' | 'zone'>) => asDate(b.start, b.zone).toFormat('d MMMM, HH:mm');
const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Не удалось выполнить действие');
const path = location.pathname.replace(/\/$/, '');
const slug = path.startsWith('/c/') ? path.slice(3) : 'studio';
const cutoff = 7200000;
function Mark() {
  return (
    <svg
      aria-hidden="true"
      width="32"
      height="32"
      viewBox="0 0 36 36"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
    >
      {Array.from({ length: 5 }, (_, i) => (
        <ellipse key={i} cx="18" cy="12" rx="8" ry="10" transform={`rotate(${72 * i} 18 18)`} />
      ))}
    </svg>
  );
}
function Logo() {
  return (
    <a className="brand" href="/" aria-label="Slotly">
      <Mark />
      Slotly
    </a>
  );
}
function Header({ user, demo }: { user: User | null; demo: boolean }) {
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function close(e: PointerEvent) {
      if (e.target instanceof Element && !e.target.closest('.mast')) setOpen(false);
    }
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setOpen(false);
        menu.current?.focus();
      }
    }
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  return (
    <header>
      <nav>
        <div
          className="mast"
          onBlur={(e) => {
            if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false);
          }}
        >
          <Logo />
          <button
            ref={menu}
            className="menu-toggle"
            aria-label="Меню"
            aria-controls="navigation"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            <span />
            <span />
          </button>
          <div id="navigation" className="links" inert={!open}>
            <a href="/">{demo ? 'Демостудия' : 'Главная'}</a>
            <a className={path === '/visits' ? 'active' : ''} href="/visits">
              Мои записи
            </a>
            <a className={path === '/admin' ? 'active' : ''} href="/admin">
              Для бизнеса
            </a>
            {user && (
              <button
                className="account"
                title={'Выйти · ' + user.phone}
                aria-label="Выйти"
                onClick={async () => {
                  try {
                    await api('/auth/logout', { method: 'POST' });
                    location.reload();
                  } catch (e) {
                    setError(errorText(e));
                  }
                }}
              >
                <span>{user.firstName}</span>
                <LogOut size={17} />
              </button>
            )}
          </div>
        </div>
        <a className="nav-shortcut" href={path === '/visits' ? '/admin' : '/visits'}>
          {path === '/visits' ? 'Для бизнеса' : 'Мои записи'}
        </a>
      </nav>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </header>
  );
}
function Credentials({ user, names }: { user: User | null; names: boolean }) {
  return (
    <>
      {user ? (
        <p className="who">
          <strong>
            {user.firstName} {user.lastName}
          </strong>{' '}
          {user.phone}
        </p>
      ) : (
        <>
          {!names ? null : (
            <div className="two">
              <label className="field">
                Имя
                <input required name="firstName" autoComplete="given-name" maxLength={60} />
              </label>
              <label className="field">
                Фамилия
                <input required name="lastName" autoComplete="family-name" maxLength={60} />
              </label>
            </div>
          )}
          <label className="field">
            Телефон
            <input
              type="tel"
              required
              name="phone"
              autoComplete="tel"
              placeholder="+7 900 123-45-67"
              maxLength={32}
            />
          </label>
        </>
      )}
      <label className="field">
        Код подтверждения
        <input
          className="code"
          name="code"
          placeholder="••••"
          inputMode="numeric"
          autoComplete="one-time-code"
          required
          pattern="[0-9]{4}"
          maxLength={4}
        />
        <small>Тестовый код для демо — 0000</small>
      </label>
    </>
  );
}
async function login(data: FormData) {
  return api<User>('/auth/login', {
    method: 'POST',
    body: JSON.stringify(Object.fromEntries(data.entries())),
  });
}
function SignIn({ setUser }: { setUser: Identity['setUser'] }) {
  const [names, setNames] = useState(false),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      setUser(await login(new FormData(e.currentTarget)));
    } catch (e) {
      if (e instanceof ApiError && e.code === 'PROFILE_REQUIRED') setNames(true);
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="card stack login" aria-busy={busy} onSubmit={submit}>
      <h1>{path === '/admin' ? 'Кабинет бизнеса' : 'Мои записи'}</h1>
      <p className="muted">
        {path === '/admin'
          ? 'Настройте расписание и получите ссылку для клиентов.'
          : 'Войдите с номером, который указывали при записи.'}
      </p>
      <Credentials user={null} names={names} />
      {error && (
        <span className="error" role="alert">
          {error}
        </span>
      )}
      <button className="btn" disabled={busy}>
        {names ? 'Зарегистрироваться' : 'Продолжить'}
      </button>
      <button
        className="btn ghost"
        type="button"
        onClick={() => {
          setNames(!names);
          setError('');
        }}
      >
        {names ? 'Уже есть аккаунт' : 'Первый раз здесь? Создать аккаунт'}
      </button>
    </form>
  );
}
function Download({ id }: { id: string }) {
  return (
    <a className="btn secondary" download href={'/api/bookings/' + id + '/calendar.ics'}>
      <CalendarPlus size={17} />В календарь
    </a>
  );
}
function Visits() {
  const [items, setItems] = useState<Booking[]>(),
    [error, setError] = useState(''),
    [cancel, setCancel] = useState(''),
    [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now),
    [more, setMore] = useState(false);
  async function loadPage(before?: string) {
    setBusy(true);
    setError('');
    try {
      // Collect all future visits before offering older history in pages.
      const result: Booking[] = [];
      let cursor = before;
      let full = false;
      do {
        const page = await api<Booking[]>('/bookings' + (cursor ? '?before=' + cursor : ''));
        result.push(...page);
        cursor = page.at(-1)?.id;
        full = page.length === 50;
      } while (full && Date.parse(result.at(-1)!.start) > Date.now());
      setItems((current) => (before ? [...(current ?? []), ...result] : result));
      setMore(full);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void loadPage();
    const timer = setInterval(() => setNow(Date.now()), 10000);
    return () => clearInterval(timer);
  }, []);
  async function remove(id: string) {
    setBusy(true);
    setError('');
    try {
      const booking = await api<Booking>('/bookings/' + id, { method: 'DELETE' });
      setItems((items) => items?.map((it) => (it.id === id ? booking : it)));
      setCancel('');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  function card(b: Booking) {
    const until = Date.parse(b.start) - now;
    return (
      <article key={b.id + (b.cancelledAt ? 'cancelled' : '')} className="card visit">
        <div>
          <p className="time">
            {stamp(b)} <small>{b.zone}</small>
          </p>
          <h3>{b.title}</h3>
          {b.cancelledAt ? (
            <span className="muted">Отменено</span>
          ) : until <= 0 ? (
            <span className="muted">{until > -3600000 ? 'Идёт сейчас' : 'Завершено'}</span>
          ) : (
            <span className="state">Подтверждено</span>
          )}
        </div>
        {!b.cancelledAt && until > 0 ? (
          <div className="actions" key={cancel === b.id ? 'ask' : 'normal'}>
            {cancel === b.id ? (
              <>
                <strong>Освободить место?</strong>
                <button className="btn secondary" disabled={busy} onClick={() => setCancel('')}>
                  Оставить
                </button>
                <button className="btn danger" aria-busy={busy} disabled={busy} onClick={() => remove(b.id)}>
                  Да, отменить
                </button>
              </>
            ) : (
              <>
                <Download id={b.id} />
                {until >= cutoff ? (
                  <button className="btn ghost" onClick={() => setCancel(b.id)}>
                    Отменить
                  </button>
                ) : (
                  <small>До начала меньше двух часов. Отмена закрыта.</small>
                )}
              </>
            )}
          </div>
        ) : (
          <a className="btn secondary" href={'/c/' + b.slug}>
            Записаться снова
          </a>
        )}
      </article>
    );
  }
  const pending = items?.filter((b) => !b.cancelledAt && Date.parse(b.start) > now).reverse();
  const history = items?.filter((b) => b.cancelledAt || Date.parse(b.start) <= now);
  return (
    <section className="stack visits">
      <h1>Мои записи</h1>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {!items && !error && <p className="loading">Ищем ваши записи…</p>}
      {pending?.length === 0 && (
        <p className="card">
          Предстоящих записей нет. Чтобы выбрать время, откройте ссылку вашего специалиста.
        </p>
      )}
      {pending?.map(card)}
      {!!history?.length && (
        <>
          <h2>История</h2>
          {history.map(card)}
        </>
      )}
      {more && (
        <button
          className="btn secondary"
          aria-busy={busy}
          disabled={busy}
          onClick={() => loadPage(items?.at(-1)?.id)}
        >
          Показать ещё
        </button>
      )}
    </section>
  );
}
function Gallery({ c }: { c: PublicCalendar }) {
  const [slide, setSlide] = useState(0);
  function follow(e: React.PointerEvent<HTMLElement>) {
    if (e.pointerType !== 'mouse' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const el = e.currentTarget;
    const box = el.getBoundingClientRect();
    el.style.setProperty('--photo-x', (0.5 - (e.clientX - box.left) / box.width) * 12 + 'px');
    el.style.setProperty('--photo-y', (0.5 - (e.clientY - box.top) / box.height) * 12 + 'px');
  }
  const capacity = c.slots[0]?.capacity;
  const photos = [
    {
      src: '/pilates.webp',
      alt: 'Участница занятия пилатесом на свежем воздухе',
      text: 'Двигайтесь в своём ритме. Начните с плавной разминки и уделите внимание дыханию.',
    },
    {
      src: '/stretch.webp',
      alt: 'Боковая растяжка на коврике в парке',
      text: 'Для занятия подойдёт удобная одежда, в которой легко двигаться. Возьмите с собой воду.',
    },
  ];
  return (
    <aside
      onPointerMove={follow}
      onPointerLeave={(e) => {
        e.currentTarget.style.removeProperty('--photo-x');
        e.currentTarget.style.removeProperty('--photo-y');
      }}
      className="gallery"
      aria-label="О занятии"
    >
      <div className="photographs">
        {photos.map((p, i) => (
          <img
            key={p.src}
            alt={p.alt}
            aria-hidden={slide !== i}
            src={p.src}
            fetchPriority={i ? 'low' : 'high'}
          />
        ))}
      </div>
      <div className="caption" aria-live="polite">
        <p key={slide}>{photos[slide].text}</p>
      </div>
      <div className="slides">
        <button aria-label="Сменить фотографию" onClick={() => setSlide(1 - slide)}>
          <Mark />
        </button>
        {photos.map((p, i) => (
          <button key={p.src} aria-label={p.alt} aria-pressed={slide === i} onClick={() => setSlide(i)} />
        ))}
      </div>
      <div className="facts">
        <span>
          <Clock3 />
          60 минут
        </span>
        {capacity && (
          <span>
            <UsersRound />
            {capacity === 1 ? 'Индивидуально' : 'До ' + capacity + ' человек'}
          </span>
        )}
        <span>
          <Globe2 />
          {c.zone === 'Europe/Moscow' ? 'Москва' : c.zone}
        </span>
      </div>
    </aside>
  );
}
type PageDate = { offset: number; selected: number };
function Picker({
  c,
  choose,
  saved,
  onSelect,
}: {
  c: PublicCalendar;
  choose: (s: Slot) => void;
  saved?: PageDate;
  onSelect: (d: PageDate) => void;
}) {
  const today = DateTime.now().setZone(c.zone).startOf('day').setLocale('ru');
  const date = (s: Slot) => asDate(s.start, c.zone);
  const groups = new Map<string, Slot[]>();
  for (const s of c.slots) {
    const key = date(s).toISODate()!;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(s);
  }
  const first = c.slots.find((s) => s.free);
  const startDay = first ? Math.max(0, Math.round(date(first).startOf('day').diff(today, 'days').days)) : 0;
  const [selected, setSelected] = useState(saved?.selected ?? startDay),
    [offset, setOffset] = useState(saved?.offset ?? Math.min(startDay, 23));
  useEffect(() => {
    onSelect({ selected, offset });
  }, [selected, offset, onSelect]);
  const day = today.plus({ days: selected });
  const days = Array.from({ length: 7 }, (_, i) => today.plus({ days: offset + i }));
  const slots = groups.get(day.toISODate()!) ?? [];
  const next = c.slots.find((s) => s.free && date(s) > day.endOf('day'));
  const [direction, setDirection] = useState('forward');
  const goto = (i: number) => {
    setDirection(i > offset ? 'forward' : 'backward');
    setOffset(i);
    const j = Array.from({ length: 7 }, (_, k) => i + k).find((k) =>
      groups.get(today.plus({ days: k }).toISODate()!)?.some((s) => s.free),
    );
    setSelected(j ?? i);
  };
  return (
    <>
      <h2>Выберите дату и время</h2>
      <div className="month">
        <strong key={offset}>
          {days[0].toFormat('LLLL')}
          {days[0].month !== days[6].month ? ' — ' + days[6].toFormat('LLLL') : ''} {days[6].year}
        </strong>
        <div>
          <button
            aria-label="Предыдущая неделя"
            disabled={!offset}
            onClick={() => goto(Math.max(offset - 7, 0))}
          >
            <ChevronLeft />
          </button>
          <button
            aria-label="Следующая неделя"
            disabled={offset === 23}
            onClick={() => goto(Math.min(offset + 7, 23))}
          >
            <ChevronRight />
          </button>
        </div>
      </div>
      <div className={'week ' + direction} key={'week-' + offset}>
        {days.map((d, i) => {
          const free = groups.get(d.toISODate()!)?.some((s) => s.free);
          return (
            <button
              key={i}
              disabled={!free}
              onClick={() => {
                setDirection(offset + i > selected ? 'forward' : 'backward');
                setSelected(offset + i);
              }}
              aria-pressed={offset + i === selected && !!free}
              aria-label={d.toFormat('d MMMM')}
            >
              <small>{d.toFormat('ccc')}</small>
              <b>{d.day}</b>
            </button>
          );
        })}
      </div>
      <h3 key={'day-' + selected} aria-live="polite" className="day">
        {day.toFormat('cccc, d MMMM')}
        {selected === 0 ? ' · сегодня' : ''}
      </h3>
      <div className={'times ' + direction} key={day.toISODate()}>
        {slots.map((s, i) => (
          <button
            style={{ animationDelay: Math.min(i, 9) * 16 + 'ms' }}
            key={s.start}
            disabled={!s.free}
            onClick={() => choose(s)}
          >
            <b>{date(s).toFormat('HH:mm')}</b>
            {s.capacity > 1 && <small>{s.free ? 'Свободно ' + s.free : 'Мест нет'}</small>}
          </button>
        ))}
      </div>
      {!slots.some((s) => s.free) && (
        <p className="muted">
          На эту дату свободных мест нет.{' '}
          {next ? (
            <button className="text" onClick={() => choose(next)}>
              Выбрать {stamp({ start: next.start, zone: c.zone })}
            </button>
          ) : (
            'Попробуйте проверить расписание позже.'
          )}
        </p>
      )}
    </>
  );
}
function Public({ user, setUser, studio }: Identity & { studio: boolean }) {
  const [expanded, setExpanded] = useState(!studio || location.hash === '#schedule');
  const panel = useRef<HTMLElement>(null);
  const [dateIndex, setDateIndex] = useState<PageDate>();
  function showSchedule() {
    setExpanded(true);
    if (studio && !location.hash) history.replaceState(null, '', '#schedule');
  }
  function showCover() {
    setExpanded(false);
    history.replaceState(null, '', location.pathname + location.search);
  }
  const [calendar, setCalendar] = useState<PublicCalendar>(),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const [slot, setSlot] = useState<Slot>(),
    [ready, setReady] = useState<Booking>(),
    [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState<Booking>(),
    [key, setKey] = useState('');
  async function load() {
    try {
      setCalendar(await api<PublicCalendar>('/calendars/' + slug));
    } catch (e) {
      setError(errorText(e));
    }
  }
  useEffect(() => {
    void load();
  }, []);
  const step = ready ? 'success' : slot ? 'details' : expanded ? 'schedule' : 'cover';
  useEffect(() => {
    if (!calendar || (step === 'cover' && window.scrollY === 0)) return;
    const target = panel.current;
    target?.focus({ preventScroll: true });
    if (target && target.getBoundingClientRect().top < 0)
      window.scrollTo({
        top: 0,
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      });
  }, [step, !!calendar]);
  function back() {
    setSlot(undefined);
    setError('');
    setConflict(undefined);
    setNotice('');
    void load();
  }
  function choose(s: Slot) {
    setError('');
    setNotice('');
    setSlot(s);
    setConflict(undefined);
    setKey(crypto.randomUUID());
    showSchedule();
  }
  async function confirm(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!slot || busy) return;
    const data = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      if (!user) setUser(await login(data));
      const visits = await api<Booking[]>('/bookings?overlaps=' + encodeURIComponent(slot.start));
      const overlap = visits.find(
        (b) =>
          !b.cancelledAt &&
          b.slug !== slug &&
          Math.abs(Date.parse(b.start) - Date.parse(slot.start)) < 3600000,
      );
      if (overlap && overlap.id !== conflict?.id) {
        setConflict(overlap);
        return;
      }
      const booking = await api<Booking>('/bookings', {
        method: 'POST',
        headers: { 'Idempotency-Key': key },
        body: JSON.stringify({ slug, start: slot.start, code: data.get('code') }),
      });
      setReady(booking);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        back();
        setNotice('Это время уже недоступно. Выберите другое свободное место.');
      } else setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  if (!calendar)
    return (
      <p role="status" className={error ? 'error' : 'loading'}>
        {error || 'Открываем расписание…'}
      </p>
    );
  const soon = calendar.slots.find((s) => s.free);
  return (
    <div className={studio ? 'public ' + step : 'public business ' + step}>
      {studio && <Gallery c={calendar} />}
      <section className="panel" ref={panel} tabIndex={-1} aria-label={calendar.title}>
        {!expanded ? (
          <div className="intro">
            <h1>{calendar.title}</h1>
            <p>Мягкая растяжка, работа с дыханием и укрепление мышц. Выберите удобное время для занятия.</p>
            <div className="booking-bar">
              {soon ? (
                <button className="soon" onClick={() => choose(soon)}>
                  <span>Ближайшее время</span>
                  <strong>{stamp({ start: soon.start, zone: calendar.zone })}</strong>
                </button>
              ) : (
                <span>Пока нет мест</span>
              )}
              <button className="nav-shortcut" onClick={showSchedule}>
                Расписание <ArrowUpRight size={17} />
              </button>
            </div>
          </div>
        ) : (
          <div key={step} className="booking-sheet">
            {!studio && (
              <div className="business-info">
                <h1>{calendar.title}</h1>
                <p>60 минут · {calendar.zone}</p>
                {soon && !slot && (
                  <button className="text" onClick={() => choose(soon)}>
                    Ближайшее время · {stamp({ start: soon.start, zone: calendar.zone })}
                  </button>
                )}
              </div>
            )}
            {studio && !ready && (
              <p className="sheet-context">
                {calendar.title} · 60 минут · {calendar.zone === 'Europe/Moscow' ? 'МСК' : calendar.zone}
              </p>
            )}
            {studio && !slot && (
              <button className="text return" onClick={showCover}>
                <ArrowLeft size={17} />К студии
              </button>
            )}
            {notice && (
              <p className="warning" role="alert">
                {notice}
              </p>
            )}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            {ready ? (
              <div className="stack done">
                <span className="tick">
                  <Check size={33} />
                </span>
                <h2>{ready.cancelledAt ? 'Запись отменена' : 'Вы записаны'}</h2>
                <p className="time">
                  {stamp(ready)} · {ready.zone}
                </p>
                <div className="actions">
                  {!ready.cancelledAt && <Download id={ready.id} />}
                  <a className="btn" href="/visits">
                    Мои записи
                  </a>
                </div>
              </div>
            ) : slot ? (
              <form className="stack" aria-busy={busy} onSubmit={confirm}>
                <button type="button" className="text" disabled={busy} onClick={back}>
                  <ArrowLeft size={17} />
                  Выбрать другое время
                </button>
                <h2>
                  {stamp({ start: slot.start, zone: calendar.zone })} –{' '}
                  {asDate(slot.start, calendar.zone).plus({ hours: 1 }).toFormat('HH:mm')}
                </h2>
                <Credentials user={user} names />
                {conflict && (
                  <div className="warning" role="alert">
                    <CircleAlert size={18} />В это время у вас есть запись в «{conflict.title}» (
                    {stamp(conflict)}, {conflict.zone}). Обе записи сохранятся.
                  </div>
                )}
                <small>
                  {Date.parse(slot.start) - Date.now() < cutoff
                    ? 'До начала меньше двух часов. Отменить эту запись уже нельзя.'
                    : 'Отменить запись можно не менее чем за два часа до начала.'}
                </small>
                <button className="btn" disabled={busy}>
                  {busy ? 'Проверяем место…' : conflict ? 'Всё равно записаться' : 'Подтвердить запись'}
                </button>
              </form>
            ) : (
              <Picker c={calendar} choose={choose} saved={dateIndex} onSelect={setDateIndex} />
            )}
          </div>
        )}
      </section>
    </div>
  );
}
function App() {
  const [state, setState] = useState<{ user: User | null; demo: boolean }>(),
    [error, setError] = useState('');
  useEffect(() => {
    api<{ user: User | null; demo: boolean }>('/auth/me')
      .then(setState)
      .catch((e) => setError(errorText(e)));
  }, []);
  if (!state)
    return (
      <main>
        <p role="status" className={error ? 'error' : 'loading'}>
          {error || 'Загрузка…'}
        </p>
      </main>
    );
  const { user, demo } = state;
  const setUser = (u: User) => setState({ ...state, user: u });
  const account = path === '/visits' || path === '/admin';
  const studio = !account && demo && slug === 'studio';
  return (
    <div className={studio ? 'experience' : 'workspace'}>
      <Header user={user} demo={demo} />
      <main>
        {account ? (
          !user ? (
            <SignIn setUser={setUser} />
          ) : path === '/admin' ? (
            <Admin user={user} />
          ) : (
            <Visits />
          )
        ) : !path && !demo ? (
          <div className="card stack login">
            <h1>Онлайн-запись</h1>
            <a className="btn" href="/admin">
              Настроить расписание
            </a>
            <a className="btn secondary" href="/visits">
              Мои записи
            </a>
          </div>
        ) : (
          <Public user={user} setUser={setUser} studio={studio} />
        )}
      </main>
    </div>
  );
}
// Short feedback also works for keyboard activation, repeated invalid submits and downloads.
function feedback(event: Event) {
  if (!(event.target instanceof Element) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (event.type === 'invalid') {
    event.target.animate([{ translate: '-4px' }, { translate: '3px' }, { translate: '0' }], {
      duration: 240,
    });
    return;
  }
  const target = event.target.closest('button,a,summary');
  target?.animate([{ scale: '.965' }, { scale: '1' }], { duration: 190, easing: 'ease-out' });
  target
    ?.querySelector('svg.lucide-calendar-plus')
    ?.animate([{ translate: '0' }, { translate: '0 4px' }, { translate: '0' }], { duration: 360 });
}
document.addEventListener('invalid', feedback, true);
document.addEventListener('click', feedback, true);
createRoot(document.getElementById('root')!).render(<App />);
