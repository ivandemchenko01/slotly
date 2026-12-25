import { useState, useEffect, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { DateTime } from 'luxon';
import {
  LogOut,
  ArrowLeft,
  ArrowRight,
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
import './base.css';

type Identity = { user: User | null; setUser: (u: User) => void };
const asDate = (iso: string, zone: string) => DateTime.fromISO(iso, { zone }).setLocale('ru');
const stamp = (b: Pick<Booking, 'start' | 'zone'>) => asDate(b.start, b.zone).toFormat('d MMMM, HH:mm');
const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Не удалось выполнить действие');
const path = location.pathname.replace(/\/$/, '');
const slug = path.startsWith('/c/') ? path.slice(3) : 'studio';
const cutoff = 7200000;
function Logo() {
  return (
    <a className="brand" href="/" aria-label="Slotly">
      <svg width="31" height="32" viewBox="0 0 32 32" fill="none" aria-hidden="true">
        <path
          d="M26 5H14C3 5 3 16 14 16H18C29 16 29 27 18 27H6"
          stroke="currentColor"
          strokeWidth="7"
          strokeLinecap="round"
        />
        <path d="M24 4L27 1M5 31L8 28" stroke="#abefb8" strokeWidth="5" />
      </svg>
      slotly
    </a>
  );
}
function Header({ user }: { user: User | null }) {
  const [error, setError] = useState('');
  return (
    <header>
      <nav>
        <Logo />
        <div className="links">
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
    <form className="card stack login" onSubmit={submit}>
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
      <article key={b.id} className="card visit">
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
          <div className="actions">
            {cancel === b.id ? (
              <>
                <strong>Освободить место?</strong>
                <button className="btn secondary" disabled={busy} onClick={() => setCancel('')}>
                  Оставить
                </button>
                <button className="btn danger" disabled={busy} onClick={() => remove(b.id)}>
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
      {!items && !error && <p>Ищем ваши записи…</p>}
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
        <button className="btn secondary" disabled={busy} onClick={() => loadPage(items?.at(-1)?.id)}>
          Показать ещё
        </button>
      )}
    </section>
  );
}
function Studio({
  calendar: c,
  soon,
  choose,
}: {
  calendar: PublicCalendar;
  soon?: Slot;
  choose: (s: Slot) => void;
}) {
  const capacity = c.slots[0]?.capacity;
  return (
    <aside className="studio">
      <svg className="waves" viewBox="0 0 420 180" aria-hidden="true" preserveAspectRatio="none">
        {Array.from({ length: 18 }, (_, i) => (
          <path
            key={i}
            d={`M -20 ${115 + i * 7} C 120 ${205 + i * 2}, 190 ${-100 + i * 12}, 440 ${45 + i * 12}`}
            stroke="currentColor"
            fill="none"
            strokeWidth="1.25"
          />
        ))}
      </svg>
      <div className="studio-content">
        <h1>{c.title}</h1>
        <div className="facts">
          <span>
            <Clock3 />
            60 минут
          </span>
          {capacity && (
            <span>
              <UsersRound />
              {capacity === 1 ? 'Индивидуально' : 'В группе до ' + capacity + ' чел.'}
            </span>
          )}
          <span>
            <Globe2 />
            {c.zone}
          </span>
        </div>
        {soon && (
          <button className="soon" onClick={() => choose(soon)}>
            <span>
              Ближайшее время<strong>{stamp({ start: soon.start, zone: c.zone })}</strong>
            </span>
            <ArrowRight size={21} />
          </button>
        )}
      </div>
    </aside>
  );
}
function Picker({ c, choose }: { c: PublicCalendar; choose: (s: Slot) => void }) {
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
  const [selected, setSelected] = useState(startDay),
    [offset, setOffset] = useState(Math.min(startDay, 23));
  const day = today.plus({ days: selected });
  const days = Array.from({ length: 7 }, (_, i) => today.plus({ days: offset + i }));
  const slots = groups.get(day.toISODate()!) ?? [];
  const next = c.slots.find((s) => s.free && date(s) > day.endOf('day'));
  const goto = (i: number) => {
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
        <strong>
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
      <div className="week">
        {days.map((d, i) => {
          const free = groups.get(d.toISODate()!)?.some((s) => s.free);
          return (
            <button
              key={i}
              disabled={!free}
              onClick={() => setSelected(offset + i)}
              aria-pressed={offset + i === selected && !!free}
              aria-label={d.toFormat('d MMMM')}
            >
              <small>{d.toFormat('ccc')}</small>
              <b>{d.day}</b>
            </button>
          );
        })}
      </div>
      <h3 className="day">
        {day.toFormat('cccc, d MMMM')}
        {selected === 0 ? ' · сегодня' : ''}
      </h3>
      <div className="times">
        {slots.map((s) => (
          <button key={s.start} disabled={!s.free} onClick={() => choose(s)}>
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
function Public({ user, setUser }: { user: User | null; setUser: Identity['setUser'] }) {
  const [calendar, setCalendar] = useState<PublicCalendar>(),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const [slot, setSlot] = useState<Slot>(),
    [ready, setReady] = useState<Booking>(),
    [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState<Booking>(),
    [key, setKey] = useState('');
  const [revision, setRevision] = useState(0);
  async function load() {
    try {
      setCalendar(await api<PublicCalendar>('/calendars/' + slug));
      setRevision((n) => n + 1);
    } catch (e) {
      setError(errorText(e));
    }
  }
  useEffect(() => {
    void load();
  }, []);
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
    document.querySelector('.panel')?.scrollIntoView({ block: 'nearest' });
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
      <p role="status" className={error ? 'error' : 'muted'}>
        {error || 'Открываем расписание…'}
      </p>
    );
  const soon = calendar.slots.find((s) => s.free);
  return (
    <div className="public">
      <Studio calendar={calendar} soon={!ready && !slot ? soon : undefined} choose={choose} />
      <section className="panel">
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
          <form className="stack" onSubmit={confirm}>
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
                <CircleAlert size={18} />В это время у вас есть запись в «{conflict.title}» ({stamp(conflict)}
                , {conflict.zone}). Обе записи сохранятся.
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
          <Picker key={revision} c={calendar} choose={choose} />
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
  if (!state) return <main>{error || 'Загрузка…'}</main>;
  const { user, demo } = state;
  const setUser = (u: User) => setState({ ...state, user: u });
  const account = path === '/visits' || path === '/admin';
  return (
    <>
      <Header user={user} />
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
          <>
            {demo && slug === 'studio' && (
              <div className="demo">
                <span>Демо</span>Пример календаря для клиентов
                <a href="/admin">
                  Создать свой <ArrowRight size={15} />
                </a>
              </div>
            )}
            <Public user={user} setUser={setUser} />
          </>
        )}
      </main>
    </>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
