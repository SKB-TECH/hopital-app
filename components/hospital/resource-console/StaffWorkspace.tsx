"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { CalendarDays, ChevronLeft, ChevronRight, Columns3, Ellipsis, Hash, ListChecks, MessageSquare, Plus, RefreshCcw, Search, Send, Smile, X } from "lucide-react";
import { api } from "@/shared/lib/http/api";
import { useMe } from "@/shared/hooks/auth.hooks";
import { hospitalValueLabel } from "@/shared/config/hospital-i18n";
import { Button } from "@/components/ui/button";
import { StatusIndicator } from "@/components/ui/status-indicator";
import { ProfessionalError } from "./ProfessionalError";
import { readError } from "./utils";

type Contact = { id: string; name: string; roles?: string[]; preview?: string; latestAt?: string };
const colleagueFunction = (person?: Contact) => person?.roles?.map((role) => hospitalValueLabel(role)).join(" · ");
type Entry = { id: string; kind?: "tasks" | "calendar"; body?: string; mine?: boolean; senderName?: string; createdAt?: string; scheduledAt?: string; title?: string; description?: string; subject?: string; status?: string; priority?: string; assignee?: string; assigneeId?: string; editable?: boolean; revision?: string };
const dateText = (value?: string) => value ? new Date(value).toLocaleString("fr-CD", { dateStyle: "medium", timeStyle: "short" }) : "—";
const inputClass = "min-w-0 rounded-md border border-border bg-background px-3 py-2 text-sm";
const statuses = { PENDING: "À faire", IN_PROGRESS: "En cours", IN_REVIEW: "À valider", DONE: "Terminée" };
const priorities: Record<string, string> = { NORMAL: "Normale", HIGH: "Haute", URGENT: "Urgente" };
const messageEmojis = ["😀", "😊", "😂", "🙂", "😉", "🙏", "👍", "👏", "🙌", "💪", "❤️", "💙", "✅", "🎉", "👀", "💬", "📌", "📅", "⏰", "💡", "🩺", "🏥", "🚑", "✨"];

type LocalMessage = { id: string; body: string; status: "pending" | "failed" };
type PendingChannel = { id: string; name: string; status: "pending" | "failed" };
type LocalTaskCompletion = { taskId: string; status: "pending" | "failed"; title?: string; update?: boolean };
type WorkspaceTaskChanges = {
  title?: string; description?: string; priority?: string; scheduledAt?: string | null; assigneeId?: string; status?: string;
};
type WorkspaceTaskUpdate = { userId: string; id: string; revision: string; changes: WorkspaceTaskChanges };

function workspaceWriteBridge() {
  return (window as Window & { doclynDesktop?: {
    connectionStatus(): Promise<{ online: boolean }>;
    updateWorkspaceTask?(input: WorkspaceTaskUpdate): Promise<boolean>;
    pendingWorkspaceChannels?(userId: string): Promise<PendingChannel[]>;
    queueWorkspaceChannel?(input: { userId: string; name: string; memberIds: FormDataEntryValue[] }): Promise<boolean>;
  } }).doclynDesktop;
}

function taskReviewBridge() {
  return (window as Window & { doclynDesktop?: {
    workspaceTaskCompletions?(userId: string): Promise<LocalTaskCompletion[]>;
    discardWorkspaceTaskCompletion?(input: { userId: string; id: string }): Promise<boolean>;
  } }).doclynDesktop;
}

export function StaffWorkspace({ section }: { section: string }) {
  const { data: user } = useMe();
  const [submitFeedback, setSubmitFeedback] = useState("");
  const [outbox, setOutbox] = useState<{ userId: string; thread: string; items: LocalMessage[] }>();
  const [outboxRefresh, setOutboxRefresh] = useState(0);
  const [discardingMessage, setDiscardingMessage] = useState<string>();
  const [taskCompletionState, setTaskCompletionState] = useState<{ userId: string; items: LocalTaskCompletion[] }>();
  const taskCompletions = taskCompletionState && taskCompletionState.userId === user?.id ? taskCompletionState.items : [];
  const [discardingCompletion, setDiscardingCompletion] = useState<string>();
  const linkedTask = useSearchParams().get("task");
  const openedTask = useRef<string | null>(null);
  const [rows, setRows] = useState<Entry[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [contact, setContact] = useState("");
  const [channels, setChannels] = useState<Array<{ id: string; name: string }>>([]);
  const [channel, setChannel] = useState("");
  const [newChannel, setNewChannel] = useState(false);
  const [channelQueue, setChannelQueue] = useState<{ userId: string; items: PendingChannel[] }>();
  const [channelQueueRefresh, setChannelQueueRefresh] = useState(0);
  const pendingChannels = channelQueue?.userId === user?.id ? channelQueue?.items ?? [] : [];
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [month, setMonth] = useState(() => new Date());
  const [compose, setCompose] = useState(false);
  const [editingTask, setEditingTask] = useState<Entry | null>(null);
  const [draggingTask, setDraggingTask] = useState("");
  const [dropColumn, setDropColumn] = useState("");
  const [initialStatus, setInitialStatus] = useState("PENDING");
  function openComposer(status = "PENDING") {
    setEditingTask(null);
    setInitialStatus(status);
    setError("");
    setCompose(true);
  }
  function openTask(task: Entry) {
    setEditingTask(task);
    setError("");
    setCompose(true);
  }
  const dialog = useRef<HTMLDialogElement>(null);
  const messageInput = useRef<HTMLTextAreaElement>(null);
  const [priorityFilter, setPriorityFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [taskView, setTaskView] = useState<"board" | "list">("board");
  const [calendarView, setCalendarView] = useState<"day" | "week" | "month">("week");
  const [showTaskDeadlines, setShowTaskDeadlines] = useState(true);
  const messages = section === "messages";
  const calendar = section === "calendar";
  const title = messages ? "Messagerie" : calendar ? "Calendrier d’équipe" : "Tâches";
  const Icon = messages ? MessageSquare : calendar ? CalendarDays : ListChecks;
  const selectedThread = channel ? `channel:${channel}` : contact ? `contact:${contact}` : "";
  const pendingMessages = outbox && outbox.userId === user?.id && outbox.thread === selectedThread
    ? outbox.items.filter((item) => !rows.some(({ id }) => id === item.id)) : [];
  const threadEndpoint = channel ? `/workspace/channels/${channel}/messages` : `/workspace/${section}`;

  useEffect(() => {
    if (!calendar) return;
    const params = new URLSearchParams(window.location.search);
    const date = params.get("date");
    const view = params.get("view");
    if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
      const value = new Date(date + "T00:00:00");
      if (Number.isFinite(value.getTime())) setMonth(value);
    }
    if (view === "day" || view === "week" || view === "month") setCalendarView(view);
  }, [calendar]);

  function showCalendar(date: Date, view = calendarView) {
    setMonth(date);
    setCalendarView(view);
    if ("doclynDesktop" in window) {
      const url = new URL(window.location.href);
      const day = [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((value, index) =>
        String(value).padStart(index === 0 ? 4 : 2, "0")).join("-");
      url.searchParams.set("date", day);
      url.searchParams.set("view", view);
      window.history.replaceState(null, "", url);
    }
  }

  const restoredThread = useRef(false);

  function selectThread(kind: "contact" | "channel", id: string) {
    restoredThread.current = true;
    setSubmitFeedback("");
    setRows([]);
    setContact(kind === "contact" ? id : "");
    setChannel(kind === "channel" ? id : "");
    if ("doclynDesktop" in window) {
      const url = new URL(window.location.href);
      url.searchParams.set("thread", `${kind}:${id}`);
      window.history.replaceState(null, "", url);
    }
  }

  useEffect(() => {
    if (!messages || restoredThread.current) return;
    const thread = new URLSearchParams(window.location.search).get("thread");
    const [kind, id] = thread?.split(":") ?? [];
    if (kind === "contact" && contacts.some((person) => person.id === id)) {
      restoredThread.current = true;
      setContact(id);
    }
    if (kind === "channel" && channels.some((item) => item.id === id)) {
      restoredThread.current = true;
      setChannel(id);
    }
  }, [messages, contacts, channels]);

  useEffect(() => {
    if (section !== "tasks" || !linkedTask || openedTask.current === linkedTask) return;
    const task = rows.find((entry) => entry.id === linkedTask && entry.editable);
    if (!task) return;
    openedTask.current = linkedTask;
    setEditingTask(task);
    setCompose(true);
  }, [section, linkedTask, rows]);

  useEffect(() => {
    if (!messages) return;
    const request = new AbortController();
    api.get("/workspace/channels", { signal: request.signal })
      .then(({ data }) => { if (!request.signal.aborted) setChannels(data); })
      .catch((err) => { if (!request.signal.aborted) setError(readError(err)); });
    return () => request.abort();
  }, [messages, refresh]);

  useEffect(() => {
    const desktop = workspaceWriteBridge();
    const userId = user?.id;
    if (!messages || !userId || !desktop?.pendingWorkspaceChannels) return;
    let active = true;
    let previous: PendingChannel[] = [];
    const read = async () => {
      const items = await desktop.pendingWorkspaceChannels?.(userId).catch(() => undefined);
      if (!active || !items) return;
      if (previous.some((item) => item.status === "pending" && !items.some(({ id }) => id === item.id))) {
        setRefresh((value) => value + 1);
      }
      previous = items;
      setChannelQueue({ userId, items });
    };
    void read();
    const timer = window.setInterval(read, 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [messages, user?.id, channelQueueRefresh]);

  useEffect(() => {
    const element = dialog.current;
    if ((compose || newChannel) && element && !element.open) element.showModal();
    if (!compose && !newChannel && element?.open) element.close();
  }, [compose, newChannel]);

  useEffect(() => {
    if (calendar) return;
    const request = new AbortController();
    api.get<Contact[]>("/workspace/contacts", { signal: request.signal })
      .then(({ data }) => setContacts(data))
      .catch((err) => { if (!request.signal.aborted) setError(readError(err)); });
    return () => request.abort();
  }, [calendar, refresh]);

  useEffect(() => {
    const request = new AbortController();
    setLoading(true);
    setRows([]);
    api.get(threadEndpoint, { params: messages && !channel ? { contact } : undefined, signal: request.signal })
      .then(({ data }) => { if (!request.signal.aborted) setRows(Array.isArray(data) ? data : data.data ?? []); })
      .catch((err) => { if (!request.signal.aborted) setError(readError(err)); })
      .finally(() => { if (!request.signal.aborted) setLoading(false); });
    return () => request.abort();
  }, [threadEndpoint, messages, contact, channel, refresh]);

  useEffect(() => {
    const bridge = taskReviewBridge();
    const userId = user?.id;
    if (section !== "tasks" || !userId || !bridge?.workspaceTaskCompletions) return;
    let active = true;
    let reading = false;
    let previous: LocalTaskCompletion[] = [];
    const read = async () => {
      if (reading) return;
      reading = true;
      try {
        const items = await bridge.workspaceTaskCompletions?.(userId);
        if (!active || !items) return;
        if (previous.some((item) => item.status === "pending" && !items.some(({ taskId }) => taskId === item.taskId))) {
          setRefresh((value) => value + 1);
        }
        previous = items;
        setTaskCompletionState({ userId, items });
      } catch {
        // Keep the last visible status until the next refresh.
      } finally {
        reading = false;
      }
    };
    void read();
    const timer = window.setInterval(read, 5000);
    window.addEventListener("doclyn:connection-restored", read);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("doclyn:connection-restored", read);
    };
  }, [section, user?.id]);

  useEffect(() => {
    const desktop = (window as Window & { doclynDesktop?: {
      workspacePendingMessages?(input: { userId: string; thread: string }): Promise<LocalMessage[]>;
    } }).doclynDesktop;
    const userId = user?.id;
    if (!messages || !selectedThread || !userId || !desktop?.workspacePendingMessages) return;
    let active = true;
    let reading = false;
    const read = async () => {
      if (reading) return;
      reading = true;
      try {
        const items = await desktop.workspacePendingMessages?.({ userId, thread: selectedThread });
        if (active && items) setOutbox({ userId, thread: selectedThread, items });
      } catch {
        // The queue remains available on this device.
      } finally {
        reading = false;
      }
    };
    void read();
    const timer = window.setInterval(read, 5000);
    window.addEventListener("doclyn:connection-restored", read);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("doclyn:connection-restored", read);
    };
  }, [messages, selectedThread, user?.id, outboxRefresh]);

  const previousOutbox = useRef<typeof outbox>(undefined);
  useEffect(() => {
    const previous = previousOutbox.current;
    previousOutbox.current = outbox;
    if (previous && outbox && previous.thread === outbox.thread && previous.userId === outbox.userId
      && previous.items.some((item) => item.status === "pending" && !outbox.items.some(({ id }) => id === item.id))) {
      setRefresh((value) => value + 1);
    }
  }, [outbox]);

  function resumeMessage(body: string) {
    const input = messageInput.current;
    if (!input) return;
    if (input.value.trim()) {
      setSubmitFeedback("Le formulaire contient déjà un message. Terminez cette saisie avant de reprendre le texte.");
      input.focus();
      return;
    }
    input.value = body;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.focus();
    setSubmitFeedback("Texte repris. Vous pouvez le modifier avant de l’envoyer.");
  }

  async function discardMessage(id: string) {
    const desktop = (window as Window & { doclynDesktop?: {
      discardWorkspaceMessage?(input: { id: string; userId: string; thread: string }): Promise<boolean>;
    } }).doclynDesktop;
    const userId = user?.id;
    const thread = selectedThread;
    if (!desktop?.discardWorkspaceMessage || !userId || !thread || discardingMessage) return;
    setDiscardingMessage(id);
    setError("");
    try {
      await desktop.discardWorkspaceMessage({ id, userId, thread });
      setOutbox((current) => current && current.userId === userId && current.thread === thread
        ? { ...current, items: current.items.filter((item) => item.id !== id) } : current);
      setOutboxRefresh((value) => value + 1);
    } catch (err) {
      setError(readError(err));
    } finally {
      setDiscardingMessage(undefined);
    }
  }

  async function discardCompletion(id: string) {
    const userId = user?.id;
    const bridge = taskReviewBridge();
    if (!userId || !bridge?.discardWorkspaceTaskCompletion || discardingCompletion) return;
    setDiscardingCompletion(id);
    setError("");
    try {
      await bridge.discardWorkspaceTaskCompletion({ userId, id });
      setTaskCompletionState((state) => state && state.userId === userId
        ? { ...state, items: state.items.filter(({ taskId }) => taskId !== id) } : state);
      setRefresh((value) => value + 1);
    } catch (err) {
      setError(readError(err));
    } finally {
      setDiscardingCompletion(undefined);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    setPending(true);
    setError("");
    setSubmitFeedback("");
    try {
      const desktop = (window as Window & { doclynDesktop?: {
        connectionStatus(): Promise<{ online: boolean }>;
        queueWorkspaceItem(input: {
          userId: string; resource: string; title: string; description?: string;
          priority?: string; scheduledAt: string | null; initialStatus?: string; assigneeId?: string;
        }): Promise<boolean>;
        queueWorkspaceMessage(input: { userId: string; thread: string; body: string }): Promise<boolean>;
      } }).doclynDesktop;
      const offline = desktop?.queueWorkspaceMessage && !(await desktop.connectionStatus()).online;
      if (messages && desktop && offline) {
        if (!user?.id || (!channel && !contact)) throw new Error("La conversation locale est indisponible.");
        await desktop.queueWorkspaceMessage({
          userId: user.id, thread: channel ? `channel:${channel}` : `contact:${contact}`, body: String(data.body ?? ""),
        });
        form.reset();
        setSubmitFeedback("Message enregistré sur ce poste. Il sera envoyé à la reconnexion.");
        setOutboxRefresh((value) => value + 1);
        return;
      }
      if (!messages && desktop?.queueWorkspaceItem && offline) {
        if (!user?.id) throw new Error("Le compte local est indisponible.");
        const assigneeId = String(data.assigneeId ?? "");
        if (editingTask) {
          const bridge = workspaceWriteBridge();
          if (!editingTask.revision || !bridge?.updateWorkspaceTask) throw new Error("La copie locale de cette tâche est indisponible.");
          await bridge.updateWorkspaceTask({
            userId: user.id, id: editingTask.id, revision: editingTask.revision,
            changes: {
              title: String(data.title ?? ""), description: String(data.description ?? ""),
              priority: String(data.priority ?? "NORMAL"), status: String(data.status),
              ...(assigneeId !== (editingTask.assigneeId ?? "") && { assigneeId }),
              scheduledAt: data.scheduledAt ? new Date(String(data.scheduledAt)).toISOString() : null,
            },
          });
          form.reset();
          setCompose(false);
          setSubmitFeedback("Modification de la tâche en attente de synchronisation.");
          return;
        }
        await desktop.queueWorkspaceItem({
          userId: user.id, resource: section, title: String(data.title ?? ""),
          scheduledAt: data.scheduledAt ? new Date(String(data.scheduledAt)).toISOString() : null,
          ...(calendar ? {} : { assigneeId, description: String(data.description ?? ""), priority: String(data.priority ?? "NORMAL"), initialStatus }),
        });
        form.reset();
        setCompose(false);
        setSubmitFeedback(calendar ? "Événement en attente de synchronisation." : "Tâche en attente de synchronisation.");
        return;
      }
      if (editingTask) {
        await api.patch(`/workspace/tasks/${editingTask.id}`, {
          ...data, scheduledAt: data.scheduledAt ? new Date(String(data.scheduledAt)).toISOString() : null,
        });
      } else await api.post(threadEndpoint, messages ? { body: data.body, recipientId: contact } : {
        ...data, status: calendar ? undefined : initialStatus, scheduledAt: data.scheduledAt ? new Date(String(data.scheduledAt)).toISOString() : undefined,
      });
      form.reset();
      setCompose(false);
      setRefresh((n) => n + 1);
    } catch (err) {
      setError(readError(err));
    } finally {
      setPending(false);
    }
  }

  async function createChannel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setPending(true);
    setError("");
    try {
      const bridge = workspaceWriteBridge();
      if (bridge?.queueWorkspaceChannel && !(await bridge.connectionStatus()).online) {
        if (!user?.id) throw new Error("Le compte local est indisponible.");
        await bridge.queueWorkspaceChannel({ userId: user.id, name: String(data.get("name") ?? ""), memberIds: data.getAll("memberIds") });
        setNewChannel(false);
        setChannelQueueRefresh((value) => value + 1);
        setSubmitFeedback("Canal en attente de confirmation. Il sera accessible après synchronisation.");
        return;
      }
      const { data: [created] } = await api.post("/workspace/channels", { name: data.get("name"), memberIds: data.getAll("memberIds") });
      setChannels((items) => [...items, created]);
      selectThread("channel", created.id);
      setNewChannel(false);
      setRefresh((value) => value + 1);
    } catch (err) {
      setError(readError(err));
    } finally {
      setPending(false);
    }
  }

  async function update(id: string, status?: string) {
    setPending(true);
    setError("");
    setSubmitFeedback("");
    try {
      const desktop = (window as Window & { doclynDesktop?: {
        connectionStatus(): Promise<{ online: boolean }>;
        completeWorkspaceTask(input: { userId: string; id: string; revision: string }): Promise<boolean>;
      } }).doclynDesktop;
      if (section === "tasks" && desktop?.completeWorkspaceTask && !(await desktop.connectionStatus()).online) {
        const task = rows.find((row) => row.id === id);
        if (!user?.id || !task?.editable || !task.revision) throw new Error("Cette tâche ne dispose pas d’une copie locale à jour.");
        if (status !== "DONE") {
          const bridge = workspaceWriteBridge();
          if (!bridge?.updateWorkspaceTask || !status) throw new Error("Ce changement de statut est indisponible.");
          await bridge.updateWorkspaceTask({ userId: user.id, id, revision: task.revision, changes: { status } });
          setSubmitFeedback("Changement de statut en attente de synchronisation.");
          return;
        }
        await desktop.completeWorkspaceTask({ userId: user.id, id, revision: task.revision });
        setRows((items) => items.map((row) => row.id === id ? { ...row, status: "DONE", editable: false } : row));
        setSubmitFeedback("Clôture enregistrée sur ce poste, en attente de synchronisation.");
        return;
      }
      await api.patch(`/workspace/${section}/${id}`, { status });
      setRefresh((n) => n + 1);
    } catch (err) {
      setError(readError(err));
    } finally {
      setPending(false);
    }
  }

  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7;
  const monthDays = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells = Math.ceil((offset + monthDays) / 7) * 7;
  const days = calendarView === "month" ? cells : calendarView === "week" ? 7 : 1;
  const calendarStart = calendarView === "month" ? new Date(first.getFullYear(), first.getMonth(), 1 - offset)
    : new Date(month.getFullYear(), month.getMonth(), month.getDate() - (calendarView === "week" ? (month.getDay() + 6) % 7 : 0));
  const moveCalendar = (step: number) => showCalendar(calendarView === "month"
    ? new Date(month.getFullYear(), month.getMonth() + step, 1)
    : new Date(month.getFullYear(), month.getMonth(), month.getDate() + step * days));
  const calendarRows = rows.filter((item) => showTaskDeadlines || item.kind !== "tasks");
  const upcoming = calendarRows.filter((item) => Date.parse(item.scheduledAt ?? "") >= Date.now()).slice(0, 5);
  const activeContact = contacts.find((person) => person.id === contact);
  const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join("").toUpperCase();
  const [activeThreadsOnly, setActiveThreadsOnly] = useState(false);
  const visibleContacts = contacts.filter((person) => (!activeThreadsOnly || person.latestAt)
    && [person.name, colleagueFunction(person), person.preview].join(" ").toLowerCase().includes(search.trim().toLowerCase()));
  const channelLinks = channels.filter((item) => item.name.toLowerCase().includes(search.trim().toLowerCase())).map((item) => (
    <button type="button" key={item.id} aria-pressed={channel === item.id} onClick={() => { if (channel !== item.id) selectThread("channel", item.id); }}
      className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm ${channel === item.id ? "bg-primary/15 font-semibold" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}>
      <Hash className="size-4 shrink-0" /><span className="truncate">{item.name}</span>
    </button>
  ));
  function insertEmoji(emoji: string) {
    const input = messageInput.current;
    if (!input) return;
    const start = input.selectionStart;
    const end = input.selectionEnd;
    if (input.value.length - (end - start) + emoji.length > input.maxLength) return;
    input.setRangeText(emoji, start, end, "end");
    input.focus();
  }
  const filtered = rows.filter((row) => (!priorityFilter || row.priority === priorityFilter)
    && (taskView !== "list" || !statusFilter || row.status === statusFilter)
    && [row.title, row.assignee].join(" ").toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  const selectedTask = taskView === "list" ? filtered.find((row) => row.id === selectedTaskId) : undefined;
  return <section className="space-y-5" data-doclyn-unsaved-input={pending ? "" : undefined}>
    {!messages && <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="flex items-center gap-3 text-2xl font-semibold"><Icon className="size-5" />{title}</h1>
      <div className="flex gap-2">
        {!messages && !calendar && <>
          <Button variant={taskView === "board" ? "default" : "outline"} aria-label="Vue tableau" aria-pressed={taskView === "board"} onClick={() => setTaskView("board")}><Columns3 className="size-4" /></Button>
          <Button variant={taskView === "list" ? "default" : "outline"} aria-label="Vue liste" aria-pressed={taskView === "list"} onClick={() => setTaskView("list")}><ListChecks className="size-4" /></Button>
        </>}
        {!messages && <Button onClick={() => openComposer()}><Plus className="size-4" />{calendar ? "Nouvel événement" : "Nouvelle tâche"}</Button>}
        <Button variant="outline" aria-label="Actualiser" onClick={() => { setError(""); setRefresh((n) => n + 1); }}><RefreshCcw className="size-4" /></Button>
      </div>
    </header>}
    {(!messages || !selectedThread) && submitFeedback && <p role="status" className="text-sm text-muted-foreground">{submitFeedback}</p>}
    {section === "tasks" && taskCompletions.length > 0 && (
      <section aria-label="Synchronisation des clôtures" className="divide-y rounded-lg border bg-card px-4">
        {taskCompletions.map((item) => (
          <div key={item.taskId} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
            <div>
              <p className="font-medium">{rows.find(({ id }) => id === item.taskId)?.title ?? item.title ?? "Tâche indisponible"}</p>
              <p className={item.status === "failed" ? "text-destructive" : "text-muted-foreground"}>
                {item.update
                  ? item.status === "failed" ? "Modification à vérifier" : "Modification en attente de confirmation"
                  : item.status === "failed" ? "Clôture à vérifier" : "Clôture en attente de confirmation"}
              </p>
            </div>
            {item.status === "failed" && <Button variant="outline" size="sm" disabled={Boolean(discardingCompletion)}
              onClick={() => void discardCompletion(item.taskId)}>{item.update ? "Retirer la modification locale" : "Retirer la clôture locale"}</Button>}
          </div>
        ))}
      </section>
    )}
    {messages && pendingChannels.length > 0 && (
      <ul aria-label="Canaux à synchroniser" className="divide-y rounded-lg border bg-card px-4">
        {pendingChannels.map((item) => <li key={item.id} className="flex items-center justify-between gap-3 py-2 text-sm">
          <span>{item.name}</span><span className={item.status === "failed" ? "text-destructive" : "text-muted-foreground"}>
            {item.status === "failed" ? "Création à vérifier" : "En attente de confirmation"}
          </span>
        </li>)}
      </ul>
    )}
    {error && <ProfessionalError message={error} />}
    <dialog ref={dialog} aria-labelledby="workspace-compose-title" onCancel={(event) => { event.preventDefault(); if (!pending) { setCompose(false); setNewChannel(false); } }} className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-auto rounded-xl border border-border bg-card p-0 text-card-foreground shadow-xl backdrop:bg-black/45">
      {newChannel && <form onSubmit={createChannel}>
        <h2 id="workspace-compose-title" className="border-b px-5 py-4 text-lg font-semibold">Nouveau canal</h2>
        <div className="space-y-4 p-5">
          {error && <ProfessionalError message={error} />}
          <label className="grid gap-2 text-sm">Nom du canal<input className={inputClass} name="name" required maxLength={80} /></label>
          <fieldset><legend className="mb-2 text-sm font-semibold">Membres</legend><div className="max-h-48 space-y-2 overflow-auto">
            {contacts.map((person) => <label key={person.id} className="flex items-center gap-2 text-sm"><input type="checkbox" name="memberIds" value={person.id} />{person.name}</label>)}
            {!contacts.length && <p className="text-sm text-muted-foreground">Aucun collègue disponible.</p>}
          </div></fieldset>
        </div>
        <div className="flex justify-end gap-2 border-t p-4"><Button type="button" variant="outline" disabled={pending} onClick={() => setNewChannel(false)}>Annuler</Button><Button disabled={pending || !contacts.length} type="submit">Créer le canal</Button></div>
      </form>}
      {compose && <form key={editingTask?.id ?? "new"} onSubmit={submit}>
        <div className="flex items-center justify-between gap-3 border-b px-5 py-4">
          <h2 id="workspace-compose-title" className="text-lg font-semibold">{editingTask ? "Modifier la tâche" : calendar ? "Nouvel événement" : "Nouvelle tâche"}</h2>
          <Button type="button" size="sm" variant="ghost" aria-label="Fermer" disabled={pending} onClick={() => setCompose(false)}><X className="size-4" /></Button>
        </div>
        <div className="grid gap-5 px-5 py-5 sm:grid-cols-2">
          {error && <div className="sm:col-span-2"><ProfessionalError message={error} /></div>}
          <label className="grid gap-2 text-sm font-medium sm:col-span-2">Titre<input name="title" defaultValue={editingTask?.title} className={`${inputClass} h-11`} placeholder={calendar ? "Ex. Réunion de service" : "Ex. Vérifier le stock du service"} required maxLength={180} /></label>
          {!calendar && <>
            <label className="grid gap-2 text-sm font-medium sm:col-span-2">Description<textarea name="description" rows={4} maxLength={6000} defaultValue={editingTask?.description} className={inputClass} /></label>
            <label className="grid gap-2 text-sm font-medium">Responsable<select name="assigneeId" defaultValue={editingTask?.assigneeId ?? ""} className={`${inputClass} h-11`}><option value="">Moi</option>{editingTask?.assigneeId && !contacts.some((person) => person.id === editingTask.assigneeId) &&
              <option value={editingTask.assigneeId}>{editingTask.assignee || "Responsable actuel"}</option>}{contacts.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>
            <label className="grid gap-2 text-sm font-medium">Priorité<select name="priority" defaultValue={editingTask?.priority ?? "NORMAL"} className={`${inputClass} h-11`}>{Object.entries(priorities).map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></label>
            {editingTask && <label className="grid gap-2 text-sm font-medium">Statut<select name="status" defaultValue={editingTask.status} className={`${inputClass} h-11`}>{Object.entries(statuses).map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></label>}
          </>}
          <label className={`grid gap-2 text-sm font-medium ${editingTask ? "" : "sm:col-span-2"}`}>{calendar ? "Date et heure" : "Échéance (facultatif)"}<input name="scheduledAt" type="datetime-local" defaultValue={editingTask?.scheduledAt ? localDateTime(editingTask.scheduledAt) : ""} required={calendar} className={`${inputClass} h-11`} /></label>
        </div>
        <div className="flex justify-end gap-2 border-t bg-muted/30 px-5 py-4">
          <Button type="button" variant="outline" disabled={pending} onClick={() => setCompose(false)}>Annuler</Button>
          <Button disabled={pending} type="submit">{pending ? "Enregistrement…" : editingTask ? "Enregistrer" : calendar ? "Créer l’événement" : "Créer la tâche"}</Button>
        </div>
      </form>}
    </dialog>
    {messages ? <div className="grid h-[calc(100dvh-9rem)] min-h-[22rem] grid-rows-[minmax(0,36%)_minmax(0,1fr)] overflow-hidden rounded-xl border bg-card md:grid-cols-[clamp(17rem,30%,23rem)_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)] xl:grid-cols-[13rem_minmax(17rem,24%)_minmax(0,1fr)]">
      <nav aria-label="Canaux de messagerie" className="hidden min-h-0 flex-col border-r bg-muted/25 xl:flex">
        <div className="flex h-14 shrink-0 items-center justify-between border-b px-3">
          <h2 className="text-sm font-semibold">Canaux</h2>
          <Button type="button" size="sm" variant="ghost" aria-label="Nouveau canal" title="Nouveau canal" onClick={() => { setError(""); setNewChannel(true); }}><Plus className="size-4" /></Button>
        </div>
        <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
          {channelLinks.length ? channelLinks : <p className="p-2 text-xs text-muted-foreground">Aucun canal.</p>}
        </div>
      </nav>
      <aside className="flex min-h-0 min-w-0 flex-col border-b md:border-b-0 md:border-r">
        <div className="flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
          <h1 className="flex items-center gap-2 font-semibold"><MessageSquare className="size-4 text-muted-foreground" />Messagerie</h1>
          <div className="flex items-center gap-1">
            <Button type="button" size="sm" className="xl:hidden" onClick={() => { setError(""); setNewChannel(true); }}><Plus className="size-4" />Nouveau canal</Button>
            <Button type="button" size="sm" variant="ghost" aria-label="Actualiser les conversations" onClick={() => { setError(""); setRefresh((n) => n + 1); }}><RefreshCcw className="size-4" /></Button>
          </div>
        </div>
        <div className="space-y-2 p-3">
          <label className="flex items-center gap-2 rounded-lg border bg-muted/30 px-3 focus-within:ring-2 focus-within:ring-ring/40"><Search className="size-4 shrink-0 text-muted-foreground" /><input className="min-w-0 flex-1 !bg-transparent py-2 text-sm outline-none" placeholder="Rechercher dans la messagerie" aria-label="Rechercher dans la messagerie" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
          <div className="flex gap-1" role="group" aria-label="Affichage des contacts">
            <Button size="sm" variant={activeThreadsOnly ? "secondary" : "ghost"} aria-pressed={activeThreadsOnly} onClick={() => setActiveThreadsOnly(true)}>Conversations</Button>
            <Button size="sm" variant={activeThreadsOnly ? "ghost" : "secondary"} aria-pressed={!activeThreadsOnly} onClick={() => setActiveThreadsOnly(false)}>Collègues</Button>
          </div>
        </div>
        <div className="min-h-0 flex-1 divide-y overflow-y-auto">
          <div className="p-3 xl:hidden">
            <h2 className="mb-2 text-sm font-semibold">Canaux</h2>
            {channelLinks}
          </div>
          {visibleContacts.map((person) => <button key={person.id} aria-pressed={contact === person.id} onClick={() => { if (contact !== person.id) selectThread("contact", person.id); }} className={`flex w-full items-center gap-3 border-l-2 px-4 py-3 text-left text-sm ${contact === person.id ? "border-primary bg-primary/10" : "border-transparent hover:bg-muted"}`}>
            <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-primary/15 font-semibold">{initials(person.name)}</span>
            <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{person.name}</span><span className="block truncate text-xs font-medium text-muted-foreground">{colleagueFunction(person)}</span><span className="block truncate text-xs text-muted-foreground">{person.preview || "Démarrer un échange"}</span></span>
            {person.latestAt && <time title={dateText(person.latestAt)} className="shrink-0 text-xs text-muted-foreground">{new Date(person.latestAt).toLocaleDateString("fr-CD", { day: "numeric", month: "short" })}</time>}
          </button>)}
          {!visibleContacts.length && <p className="p-4 text-sm text-muted-foreground">{activeThreadsOnly ? "Aucune conversation trouvée." : "Aucun collègue trouvé."}</p>}
        </div>
      </aside>
      {contact || channel ? <div className="flex min-h-0 min-w-0 flex-col">
        <div className="flex min-h-14 shrink-0 items-center gap-3 border-b px-4">
          <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-primary/15 text-sm font-semibold">{channel ? "#" : initials(activeContact?.name ?? "")}</span>
          <div className="min-w-0"><h2 className="truncate font-semibold">{channel ? channels.find((item) => item.id === channel)?.name : activeContact?.name}</h2><p className="truncate text-xs text-muted-foreground">{channel ? "Canal privé" : colleagueFunction(activeContact)}</p></div>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-5 sm:px-6" aria-live="polite">
          {loading ? <p className="text-sm text-muted-foreground">Chargement…</p> : !rows.length && !pendingMessages.length && <p className="text-sm text-muted-foreground">Aucun message dans cette conversation.</p>}
          {rows.map((row) => <div key={row.id} className={`w-fit max-w-[85%] ${row.mine ? "ml-auto text-right" : ""}`}>{channel && !row.mine && <p className="pb-1 text-xs font-semibold">{row.senderName}</p>}<p className={`whitespace-pre-wrap break-words rounded-xl px-3 py-2 text-left text-sm ${row.mine ? "bg-primary text-primary-foreground" : "bg-muted"}`}>{row.body}</p><time className="text-xs text-muted-foreground">{dateText(row.createdAt)}</time></div>)}
          {pendingMessages.map((item) => (
            <div key={item.id} className="ml-auto w-fit max-w-[85%]">
              <p className="whitespace-pre-wrap break-words rounded-xl border bg-muted px-3 py-2 text-sm">{item.body}</p>
              <p className={item.status === "failed" ? "text-right text-xs text-destructive" : "text-right text-xs text-muted-foreground"}>
                {item.status === "failed" ? "Envoi à vérifier" : "En attente d’envoi"}
              </p>
              {item.status === "failed" && <div className="mt-1 flex flex-wrap justify-end gap-1">
                <Button variant="ghost" size="sm" disabled={pending} onClick={() => resumeMessage(item.body)}>Reprendre le texte</Button>
                <Button variant="ghost" size="sm" disabled={Boolean(discardingMessage)}
                  onClick={() => void discardMessage(item.id)}>Retirer de la file</Button>
              </div>}
            </div>
          ))}
        </div>
        <form key={channel || contact} onSubmit={submit} className="m-3 flex shrink-0 flex-col rounded-xl border bg-background focus-within:ring-2 focus-within:ring-ring/40 sm:mx-6">
          {submitFeedback && <p role="status" className="px-3 pt-2 text-xs text-muted-foreground">{submitFeedback}</p>}
          <textarea ref={messageInput} name="body" required maxLength={4000} aria-label="Message" placeholder={channel ? "Écrire dans le canal…" : "Écrire un message…"} rows={2} className="max-h-28 resize-none !bg-transparent px-3 pt-2 text-sm outline-none" />
          <div className="flex items-center justify-between px-2 pb-2">
            <details className="relative">
              <summary aria-label="Choisir un émoji" title="Choisir un émoji" className="grid size-9 cursor-pointer list-none place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground [&::-webkit-details-marker]:hidden"><Smile className="size-5" /></summary>
              <div className="absolute bottom-full left-0 z-20 mb-2 grid w-48 grid-cols-6 gap-0.5 rounded-lg border bg-popover p-2 text-popover-foreground shadow-lg">
                {messageEmojis.map((emoji) => <button key={emoji} type="button" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); insertEmoji(emoji); }} className="grid aspect-square place-items-center rounded text-base hover:bg-muted">{emoji}</button>)}
              </div>
            </details>
            <Button size="sm" type="submit" disabled={pending}><Send className="size-4" />Envoyer</Button>
          </div>
        </form>
      </div> : <p className="m-auto p-6 text-sm text-muted-foreground">Sélectionnez un collègue pour commencer.</p>}
    </div> : calendar ? <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_16rem]">
      <div className="overflow-hidden rounded-lg border bg-card">
      <div className="flex flex-wrap items-center gap-2 p-3">
        <Button variant="outline" size="sm" onClick={() => showCalendar(new Date())}>Aujourd’hui</Button>
        {[-1, 1].map((direction) => <Button key={direction} variant="outline" size="sm" aria-label={direction < 0 ? "Période précédente" : "Période suivante"} onClick={() => moveCalendar(direction)}>{direction < 0 ? <ChevronLeft className="size-4" /> : <ChevronRight className="size-4" />}</Button>)}
        <h2 className="mr-auto font-semibold capitalize">{calendarView === "month" ? month.toLocaleDateString("fr-CD", { month: "long", year: "numeric" }) : calendarStart.toLocaleDateString("fr-CD", { day: "numeric", month: "long", year: "numeric" })}</h2>
        {([["day", "Jour"], ["week", "Semaine"], ["month", "Mois"]] as const).map(([value, label]) => <Button key={value} size="sm" variant={calendarView === value ? "default" : "outline"} aria-pressed={calendarView === value} onClick={() => showCalendar(month, value)}>{label}</Button>)}
      </div>
      {loading && <p className="px-3 pb-3 text-sm">Chargement…</p>}
      <div className="overflow-x-auto">
      <div className={`grid border-t text-sm ${days === 1 ? "grid-cols-1" : "min-w-[620px] grid-cols-7"}`}>
        {calendarView === "month" && ["Lun.", "Mar.", "Mer.", "Jeu.", "Ven.", "Sam.", "Dim."].map((day) => <div key={day} className="bg-muted p-2">{day}</div>)}
        {Array.from({ length: days }, (_, index) => {
          const day = new Date(calendarStart.getFullYear(), calendarStart.getMonth(), calendarStart.getDate() + index);
          const events = calendarRows.filter((item) => {
            const date = new Date(item.scheduledAt ?? "");
            return date.toDateString() === day.toDateString();
          });
          return <div key={index} className={`space-y-2 border-r border-t p-2 ${calendarView === "month" ? "min-h-24" : "min-h-64"} ${calendarView === "month" && day.getMonth() !== month.getMonth() ? "bg-muted/50" : ""}`}>
            <span className={`inline-block rounded px-1 font-medium ${day.toDateString() === new Date().toDateString() ? "bg-primary/15" : ""}`}>{calendarView === "month" ? day.getDate() : day.toLocaleDateString("fr-CD", { weekday: "short", day: "numeric", month: "short" })}</span>
            {events.map((item) => <div key={item.id} className={`break-words rounded border-l-2 px-2 py-1 text-xs ${item.kind === "tasks" ? "border-muted-foreground bg-muted" : "border-primary bg-primary/10"}`}>
              <time className="block text-muted-foreground">{new Date(item.scheduledAt!).toLocaleTimeString("fr-CD", { hour: "2-digit", minute: "2-digit" })}{item.kind === "tasks" ? " · Échéance" : ""}</time>
              {item.kind === "tasks" ? <a href={`?resource=tasks&task=${encodeURIComponent(item.id)}`} className={`font-medium hover:underline ${item.status === "DONE" ? "line-through" : ""}`}>{item.title}</a> : item.title}
            </div>)}
          </div>;
        })}
      </div>
      </div>
      </div>
      <aside className="self-start space-y-3 rounded-lg border bg-card p-4">
        <label className="grid gap-2 text-sm font-semibold">Aller à une date<input className={inputClass} type="date" onChange={(e) => { if (e.target.value) { const [y,m,d] = e.target.value.split("-").map(Number); showCalendar(new Date(y,m - 1,d)); } }} /></label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showTaskDeadlines} onChange={(e) => setShowTaskDeadlines(e.target.checked)} />Afficher les échéances des tâches</label>
        <h2 className="border-t pt-3 text-sm font-semibold">À venir</h2>
        {!upcoming.length && <p className="text-sm text-muted-foreground">Aucun événement ni échéance à venir.</p>}
        {upcoming.map((item) => <button key={item.id} type="button" onClick={() => showCalendar(new Date(item.scheduledAt!), "day")} className="block w-full rounded border-l-2 border-primary bg-muted/50 p-2 text-left text-sm hover:bg-muted">{item.title}<span className="block text-xs text-muted-foreground">{dateText(item.scheduledAt)}</span></button>)}
      </aside>
    </div> : <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-card p-3">
        <label className="flex min-w-0 flex-1 items-center gap-2 rounded-md border px-3"><Search className="size-4 shrink-0 text-muted-foreground" /><input className="min-w-0 flex-1 bg-transparent py-2 text-sm outline-none" aria-label="Rechercher une tâche" placeholder="Rechercher une tâche" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
        <select className={inputClass} aria-label="Filtrer par priorité" value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)}><option value="">Toutes les priorités</option>{Object.entries(priorities).map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select>
        {taskView === "list" && <select className={inputClass} aria-label="Filtrer par statut" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}><option value="">Tous les statuts</option>{Object.entries(statuses).map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select>}
      </div>
      {loading ? <p className="text-sm text-muted-foreground">Chargement…</p> : taskView === "board" ? <div className="grid items-start gap-4 overflow-x-auto pb-3 [grid-template-columns:repeat(4,minmax(13rem,1fr))]">
        {Object.entries(statuses).map(([status, label]) => {
          const tasks = filtered.filter((row) => row.status === status);
          const columnColor = status === "IN_PROGRESS" ? "border-primary/30 bg-primary/15 text-foreground"
            : status === "IN_REVIEW" ? "border-primary/20 bg-primary/8 text-foreground"
              : "border-border bg-muted text-foreground";
          return <section key={status} className={`min-w-0 space-y-2 rounded-md ${dropColumn === status ? "bg-primary/10 ring-2 ring-inset ring-primary/40" : ""}`}
            onDragOver={(event) => { if (draggingTask && !pending) { event.preventDefault(); event.dataTransfer.dropEffect = "move"; setDropColumn(status); } }}
            onDrop={(event) => {
              event.preventDefault();
              const task = rows.find((row) => row.id === draggingTask);
              setDraggingTask("");
              setDropColumn("");
              if (task?.editable && task.status !== status && !pending) void update(task.id, status);
            }}>
            <div className={`flex min-h-10 items-center justify-between rounded-md border px-3 ${columnColor}`}>
              <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide">{status === "DONE" ? "Terminées" : label}<span className="rounded-full bg-background/75 px-2 py-0.5 tabular-nums text-muted-foreground" aria-label={`${tasks.length} tâches`}>{tasks.length}</span></h2>
              {status !== "DONE" && <button type="button" aria-label={`Ajouter dans ${label}`} className="rounded p-1 hover:bg-background/70" onClick={() => openComposer(status)}><Plus className="size-4" /></button>}
            </div>
            <div className="space-y-2">
              {!tasks.length && <p className="p-2 text-xs text-muted-foreground">Aucune tâche.</p>}
              {tasks.map((row) => <article key={row.id} draggable={Boolean(row.editable && !pending)}
                onDragStart={(event) => { event.dataTransfer.setData("text/plain", row.id); event.dataTransfer.effectAllowed = "move"; setDraggingTask(row.id); }}
                onDragEnd={() => { setDraggingTask(""); setDropColumn(""); }}
                className={`flex items-start gap-2.5 rounded-md border border-l-[3px] bg-card px-3 py-2.5 shadow-sm ${row.editable ? "cursor-grab" : ""} ${row.priority === "URGENT" ? "border-l-destructive" : row.priority === "HIGH" ? "border-l-primary" : "border-l-border"}`}>
                <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-full bg-primary/15 text-[10px] font-bold text-foreground">{initials(row.assignee ?? "") || "—"}</span>
                <div className="min-w-0 flex-1">
                  <h3 className="break-words text-sm font-semibold leading-snug">{row.editable ? <button type="button" onClick={() => openTask(row)} className="text-left hover:underline">{row.title}</button> : row.title}</h3>
                  {row.description && <p className="line-clamp-2 whitespace-pre-line break-words text-xs text-muted-foreground">{row.description}</p>}
                  <p className="truncate text-xs text-muted-foreground">{row.assignee || "Sans responsable"}{row.priority && row.priority !== "NORMAL" ? ` · ${priorities[row.priority]}` : ""}</p>
                  {row.scheduledAt && <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground"><CalendarDays className="size-3 shrink-0" />{dateText(row.scheduledAt)}</p>}
                </div>
                {row.editable && <details className="relative shrink-0">
                  <summary aria-label={`Déplacer ${row.title}`} className="grid size-7 cursor-pointer list-none place-items-center rounded hover:bg-muted [&::-webkit-details-marker]:hidden"><Ellipsis className="size-4" /></summary>
                  <div className="absolute right-0 z-10 mt-1 w-36 rounded-md border bg-popover p-1 text-popover-foreground shadow-md">
                    {Object.entries(statuses).filter(([value]) => value !== status).map(([value,text]) => <button key={value} type="button" disabled={pending} onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); void update(row.id, value); }} className="block w-full rounded px-2 py-1.5 text-left text-xs hover:bg-muted disabled:opacity-50">{text}</button>)}
                  </div>
                </details>}
              </article>)}
              {status !== "DONE" && <button type="button" onClick={() => openComposer(status)} className="flex w-full items-center gap-2 rounded-md bg-muted px-3 py-2 text-left text-sm text-muted-foreground hover:bg-accent hover:text-accent-foreground"><Plus className="size-4" />Ajouter une tâche</button>}
            </div>
          </section>;
        })}
      </div> : <div className="overflow-hidden rounded-lg border bg-card">
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <h2 className="font-semibold">Liste des tâches</h2>
          <p className="text-sm text-muted-foreground">{filtered.length} sur {rows.length}</p>
        </div>
        {selectedTask && <div role="region" aria-label="Actions de la tâche sélectionnée" className="flex flex-wrap items-center gap-3 border-t bg-muted/40 px-4 py-2 text-sm">
          <span className="font-semibold">1 tâche sélectionnée</span>
          {selectedTask.editable && <>
            <Button type="button" size="sm" variant="outline" onClick={() => openTask(selectedTask)}>Modifier</Button>
            <select aria-label="Changer le statut de la tâche sélectionnée" className={inputClass} value={selectedTask.status} disabled={pending} onChange={(e) => void update(selectedTask.id, e.target.value)}>{Object.entries(statuses).map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select>
          </>}
          <Button type="button" size="sm" variant="ghost" className="ml-auto" onClick={() => setSelectedTaskId(null)}>Désélectionner</Button>
        </div>}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[42rem] text-left text-sm">
            <thead className="border-y bg-muted/50 text-muted-foreground"><tr>
              <th scope="col" className="w-12"><span className="sr-only">Sélection</span></th>
              {["Tâche", "Responsable", "Priorité", "Échéance", "Statut"].map((label) => <th key={label} scope="col" className="px-4 py-3 font-semibold">{label}</th>)}
            </tr></thead>
            <tbody className="divide-y">
              {!filtered.length && <tr><td colSpan={6} className="px-4 py-6 text-center text-muted-foreground">Aucune tâche.</td></tr>}
              {filtered.map((row) => <tr key={row.id} className={selectedTask?.id === row.id ? "bg-primary/10" : "hover:bg-muted/30"}>
                <td className="text-center"><input type="checkbox" className="size-4 cursor-pointer accent-primary" aria-label={`Sélectionner la tâche ${row.title}`} checked={selectedTask?.id === row.id} onChange={(event) => setSelectedTaskId(event.target.checked ? row.id : null)} /></td>
                <th scope="row" className="max-w-xs break-words px-4 py-3 font-semibold">{row.title}</th>
                <td className="px-4 py-3"><span className="inline-flex items-center gap-2"><span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-full bg-primary/15 text-[10px] font-bold">{initials(row.assignee ?? "") || "—"}</span>{row.assignee || "Sans responsable"}</span></td>
                <td className="px-4 py-3">{priorities[row.priority ?? ""] ?? "—"}</td>
                <td className="whitespace-nowrap px-4 py-3">{dateText(row.scheduledAt)}</td>
                <td className="px-4 py-3"><StatusIndicator value={row.status}>{statuses[row.status as keyof typeof statuses] ?? "—"}</StatusIndicator></td>
              </tr>)}
            </tbody>
          </table>
        </div>
      </div>}
    </div>}
  </section>;
}

function localDateTime(value: string) {
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
