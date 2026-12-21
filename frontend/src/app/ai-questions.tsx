"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { CheckCircle2, KeyRound, Sparkles, X } from "lucide-react";
import { useMemo, useRef, useState, type FormEvent } from "react";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { api, errorMessage } from "./api";
import { MutationFeedback, RequestFeedback, useRequest, type FormState } from "./staff-ui";
import "./ai-questions.css";

type Props = { currentUserId: string; topics: { id: string; label: string }[]; onSaved: (count: number) => void };
type Draft = { prompt: string; options: string[]; correctIndex: number };
type Choice = Draft & { selected: boolean };
type KeyStatus = { configured: boolean };
const path = "/questions/ai";
const providers = {
  gemini: { label: "Gemini", model: "Gemini 3.5 Flash-Lite", keyUrl: "https://aistudio.google.com/apikey" },
  openai: { label: "OpenAI", model: "GPT-5.4 mini", keyUrl: "https://platform.openai.com/api-keys" },
};
const letters = ["A", "B", "C", "D"];
const difficulties = { easy: "Kolay", medium: "Orta", hard: "Zor" };

export function AiQuestions({ currentUserId, topics, onSaved }: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);

  function close() {
    if (busy || (preview && !window.confirm("Kaydedilmemiş soru taslakları silinsin mi?"))) return;
    setPreview(false);
    setOpen(false);
  }

  return (
    <Dialog.Root open={open} onOpenChange={(next) => next ? setOpen(true) : close()}>
      <Dialog.Trigger asChild>
        <Button variant="outline"><Sparkles size={17} aria-hidden /> Yapay zekâ ile üret</Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="ai-backdrop" />
        <Dialog.Content className="content-panel ai-dialog" onPointerDownOutside={(event) => event.preventDefault()}>
          <header className="ai-header">
            <div>
              <Dialog.Title>{preview ? "Soruları incele" : "Yapay zekâ ile soru üret"}</Dialog.Title>
              <Dialog.Description className="muted">
                {preview ? "Metinleri ve doğru cevapları kontrol edip kaydetmek istediklerinizi seçin."
                  : "Seçtiğiniz konudan dört seçenekli sorular hazırlayın."}
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <Button variant="ghost" size="icon" aria-label="Kapat" disabled={busy}><X size={20} /></Button>
            </Dialog.Close>
          </header>
          <Workshop currentUserId={currentUserId} topics={topics} busy={busy} setBusy={setBusy} setPreview={setPreview}
            onSaved={(count) => { setPreview(false); setOpen(false); onSaved(count); }} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Workshop({ currentUserId, topics, onSaved, busy, setBusy, setPreview }: Props & {
  busy: boolean; setBusy: (busy: boolean) => void; setPreview: (preview: boolean) => void;
}) {
  const headers = useMemo(() => ({ "X-Exam-User": currentUserId }), [currentUserId]);
  const [provider, setProvider] = useState<keyof typeof providers>("gemini");
  const geminiKey = useRequest<KeyStatus>(path + "/key?provider=gemini", headers);
  const openAiKey = useRequest<KeyStatus>(path + "/key?provider=openai", headers);
  const key = provider === "gemini" ? geminiKey : openAiKey;
  const keyPath = path + "/key?provider=" + provider;
  const { label, model, keyUrl } = providers[provider];
  const [editingKey, setEditingKey] = useState(false);
  const [feedback, setFeedback] = useState<FormState>({});
  const [topicId, setTopicId] = useState("");
  const [difficulty, setDifficulty] = useState<keyof typeof difficulties>("medium");
  const [count, setCount] = useState(5);
  const [drafts, setDrafts] = useState<Choice[]>([]);
  const selected = drafts.filter((draft) => draft.selected);
  const keyInput = useRef<HTMLInputElement>(null);
  const topic = topics.find((item) => item.id === topicId);

  async function perform(action: () => Promise<void>) {
    if (busy) return;
    setFeedback({});
    setBusy(true);
    try { await action(); }
    catch (error) { setFeedback({ error: errorMessage(error) }); }
    finally { setBusy(false); }
  }

  function saveKey(event: FormEvent) {
    event.preventDefault();
    const apiKey = keyInput.current?.value.trim();
    if (!apiKey || busy) return;
    if (keyInput.current) keyInput.current.value = "";
    void perform(async () => {
      await api(keyPath, { headers, method: "PUT", body: JSON.stringify({ apiKey }) });
      setEditingKey(false);
      key.reload();
      setFeedback({ success: "Anahtar kaydedildi. Erişim, ilk üretim isteğinde kontrol edilecek." });
    });
  }

  function deleteKey() {
    if (busy || !window.confirm(`Kayıtlı ${label} anahtarı bu hesaptan kaldırılsın mı?`)) return;
    void perform(async () => {
      await api(keyPath, { headers, method: "DELETE" });
      key.reload();
      setFeedback({ success: "Anahtar hesabınızdan kaldırıldı." });
    });
  }

  function generate(event: FormEvent) {
    event.preventDefault();
    if (!topic || !key.data?.configured || editingKey) return;
    void perform(async () => {
      const batch = await api<Draft[]>(path + "/generate", {
        headers, method: "POST", body: JSON.stringify({ topicId, difficulty, count, provider }),
      });
      setDrafts(batch.map((draft) => ({ ...draft, selected: true })));
      setPreview(true);
    });
  }

  function saveQuestions(event: FormEvent) {
    event.preventDefault();
    if (!selected.length) return;
    void perform(async () => {
      const questions = selected.map(({ prompt, options, correctIndex }) => ({ prompt, options, correctIndex }));
      await api(path + "/import", { headers, method: "POST", body: JSON.stringify({ topicId, difficulty, questions }) });
      onSaved(questions.length);
    });
  }

  if (drafts.length) return (
    <form onSubmit={saveQuestions} className="ai-review">
      <div className="form-grid ai-scroll">
        <p className="muted">{topic?.label} · {difficulties[difficulty]} · {drafts.length} soru · {model}</p>
        {drafts.map((draft, index) => (
          <DraftEditor key={index} draft={draft} index={index} busy={busy}
            update={(change) => setDrafts((current) => current.map((item, i) => i === index ? { ...item, ...change } : item))} />
        ))}
      </div>
      <footer className="ai-footer">
        <MutationFeedback state={feedback} />
        <div className="button-row">
          <Button variant="outline" disabled={busy} onClick={() => {
            if (!window.confirm("Taslaklar silinip üretim ayarlarına dönülsün mü?")) return;
            setDrafts([]); setPreview(false); setFeedback({});
          }}>Ayarlara dön</Button>
          <Button type="submit" disabled={busy || !selected.length}>
            {busy ? "Kaydediliyor…" : `${selected.length} soruyu bankaya ekle`}
          </Button>
        </div>
      </footer>
    </form>
  );

  return (
    <div className="form-grid ai-scroll">
      <label className="field">
        <span>Yapay zekâ sağlayıcısı</span>
        <select value={provider} disabled={busy} onChange={(event) => {
          setProvider(event.target.value as keyof typeof providers);
          setEditingKey(false);
          setFeedback({});
        }}>
          <option value="gemini">Gemini · Gemini 3.5 Flash-Lite</option>
          <option value="openai">OpenAI · GPT-5.4 mini</option>
        </select>
      </label>
      <section className="ai-key">
        {!key.data ? <RequestFeedback error={key.error} reload={key.reload} /> : key.data.configured && !editingKey ? (
          <div className="button-row">
            <span className="ai-key-ready"><CheckCircle2 size={17} aria-hidden /> Anahtar kayıtlı</span>
            <Button size="compact" variant="outline" disabled={busy}
              onClick={() => { setEditingKey(true); setFeedback({}); }}>Değiştir</Button>
            <Button size="compact" variant="ghost" disabled={busy} onClick={deleteKey}>Kaldır</Button>
          </div>
        ) : (
          <form key={provider} onSubmit={saveKey} className="form-grid">
            <label className="field">
              <span className="button-row"><KeyRound size={16} aria-hidden /> {label} API anahtarı</span>
              <Input type="password" ref={keyInput} required minLength={20} maxLength={512} placeholder={provider === "openai" ? "sk-…" : undefined}
                autoComplete="off" spellCheck={false} disabled={busy} />
            </label>
            <p className="muted">Sunucuda şifrelenir ve yalnızca hesabınız için kullanılır.{" "}
              <a href={keyUrl} target="_blank" rel="noopener noreferrer">{label} anahtarı alın</a>
            </p>
            <div className="button-row">
              <Button type="submit" size="compact" disabled={busy}>{busy ? "Kaydediliyor…" : "Anahtarı kaydet"}</Button>
              {editingKey && <Button variant="ghost" size="compact" disabled={busy}
                onClick={() => { setEditingKey(false); setFeedback({}); }}>Vazgeç</Button>}
            </div>
          </form>
        )}
      </section>
      <MutationFeedback state={feedback} />
      {!topics.length ? <p className="empty-state">Önce Dersler ve konular bölümünde bir konu oluşturun.</p> : (
        <form className="form-grid" onSubmit={generate}>
          <label className="field">
            <span>Ders ve konu</span>
            <select required value={topicId} disabled={busy} onChange={(event) => setTopicId(event.target.value)}>
              <option value="">Konu seçin</option>
              {topics.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </label>
          <div className="option-settings">
            <label className="field">
              <span>Soru sayısı</span>
              <select value={count} disabled={busy} onChange={(event) => setCount(Number(event.target.value))}>
                {Array.from({ length: 10 }, (_, i) => <option key={i}>{i + 1}</option>)}
              </select>
            </label>
            <label className="field">
              <span>Zorluk</span>
              <select value={difficulty} disabled={busy}
                onChange={(event) => setDifficulty(event.target.value as keyof typeof difficulties)}>
                {Object.entries(difficulties).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
          </div>
          <p className="muted">Üretim için ders ve konu adı, zorluk ve soru sayısı seçtiğiniz sağlayıcıya gönderilir.
            API kullanımı ücretli olabilir. Sorular önce önizlemede açılır.</p>
          <Button type="submit" disabled={!topic || busy || !key.data?.configured || editingKey}>
            <Sparkles size={17} aria-hidden />
            {busy && key.data?.configured && !editingKey ? "İşleniyor…" : `${count} soru üret`}
          </Button>
        </form>
      )}
    </div>
  );
}

function DraftEditor({ draft, index, busy, update }: {
  draft: Choice; index: number; busy: boolean; update: (change: Partial<Choice>) => void;
}) {
  return (
    <fieldset className="ai-draft" disabled={busy}>
      <legend>
        <label className="button-row">
          <input type="checkbox" disabled={busy} checked={draft.selected} onChange={(event) => update({ selected: event.target.checked })} />
          {index + 1}. soruyu ekle
        </label>
      </legend>
      {draft.selected ? (
        <div className="form-grid">
          <label className="field">
            <span>Soru metni</span>
            <textarea required minLength={3} maxLength={500} value={draft.prompt}
              onChange={(event) => update({ prompt: event.target.value })} />
          </label>
          {draft.options.map((option, i) => (
            <label key={i} className="field option-field" data-correct={draft.correctIndex === i}>
              <span>{letters[i]}<span className="sr-only"> seçeneği</span></span>
              <textarea required rows={2} maxLength={200} value={option}
                onChange={(event) => update({ options: draft.options.map((value, j) => j === i ? event.target.value : value) })} />
            </label>
          ))}
          <label className="field">
            <span>Doğru seçenek</span>
            <select value={draft.correctIndex} onChange={(event) => update({ correctIndex: Number(event.target.value) })}>
              {letters.map((letter, i) => <option key={letter} value={i}>{letter}</option>)}
            </select>
          </label>
        </div>
      ) : <p className="muted">{draft.prompt}</p>}
    </fieldset>
  );
}
