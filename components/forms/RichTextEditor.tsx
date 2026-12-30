"use client";

import { useEffect, useRef, useState } from "react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import {
  Bold,
  Eraser,
  Heading2,
  Heading3,
  Italic,
  Link2,
  List,
  ListOrdered,
  Quote,
  Underline,
} from "lucide-react";

type Props = {
  value: string;
  onChange: (value: string) => void;
  minHeight?: string;
  allowLinks?: boolean;
};

export default function RichTextEditor({ value, onChange, minHeight = "min-h-40", allowLinks = true }: Props) {
  const editorRef = useRef<HTMLDivElement>(null);
  const selectionRef = useRef<Range | null>(null);
  const [linkDialogOpen, setLinkDialogOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    if (editor.innerHTML !== value) editor.innerHTML = value || "";
  }, [value]);

  const run = (command: string, argument?: string) => {
    editorRef.current?.focus();
    document.execCommand(command, false, argument);
    onChange(editorRef.current?.innerHTML ?? "");
  };

  const addLink = () => {
    const selection = window.getSelection();
    selectionRef.current = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
    setLinkUrl("");
    setLinkDialogOpen(true);
  };

  const confirmLink = () => {
    const url = linkUrl.trim();
    if (!url) return;
    const selection = window.getSelection();
    if (selectionRef.current && selection) {
      selection.removeAllRanges();
      selection.addRange(selectionRef.current);
    }
    run("createLink", url);
    setLinkDialogOpen(false);
  };

  return (
    <><div className="overflow-hidden rounded border border-border bg-card focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-100">
      <div className="flex flex-wrap items-center gap-1 border-b border-border bg-muted/55 p-2">
        <ToolButton label="Bold" onClick={() => run("bold")}><Bold className="size-4" /></ToolButton>
        <ToolButton label="Italic" onClick={() => run("italic")}><Italic className="size-4" /></ToolButton>
        <ToolButton label="Underline" onClick={() => run("underline")}><Underline className="size-4" /></ToolButton>
        <Divider />
        <ToolButton label="Heading 2" onClick={() => run("formatBlock", "h2")}><Heading2 className="size-4" /></ToolButton>
        <ToolButton label="Heading 3" onClick={() => run("formatBlock", "h3")}><Heading3 className="size-4" /></ToolButton>
        <ToolButton label="Quote" onClick={() => run("formatBlock", "blockquote")}><Quote className="size-4" /></ToolButton>
        <Divider />
        <ToolButton label="Bulleted list" onClick={() => run("insertUnorderedList")}><List className="size-4" /></ToolButton>
        <ToolButton label="Numbered list" onClick={() => run("insertOrderedList")}><ListOrdered className="size-4" /></ToolButton>
        {allowLinks && <ToolButton label="Link" onClick={addLink}><Link2 className="size-4" /></ToolButton>}
        <ToolButton label="Clear formatting" onClick={() => run("removeFormat")}><Eraser className="size-4" /></ToolButton>
      </div>
      <div
        ref={editorRef}
        contentEditable
        suppressContentEditableWarning
        onInput={(event) => onChange(event.currentTarget.innerHTML)}
        className={`${minHeight} w-full overflow-y-auto px-4 py-3 text-sm leading-6 text-slate-800 outline-none [&_a]:text-blue-600 [&_blockquote]:border-l-4 [&_blockquote]:border-slate-300 [&_blockquote]:pl-3 [&_h2]:text-lg [&_h2]:font-bold [&_h3]:text-base [&_h3]:font-bold [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5`}
      />
    </div>
    <AlertDialog open={linkDialogOpen} onOpenChange={setLinkDialogOpen}>
      <AlertDialogContent>
        <AlertDialogHeader><AlertDialogTitle>Ajouter un lien</AlertDialogTitle><AlertDialogDescription>Saisissez l’adresse complète du lien à appliquer au texte sélectionné.</AlertDialogDescription></AlertDialogHeader>
        <input autoFocus type="url" value={linkUrl} onChange={(event) => setLinkUrl(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); confirmLink(); } }} placeholder="https://exemple.com" className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring" />
        <AlertDialogFooter><AlertDialogCancel>Annuler</AlertDialogCancel><AlertDialogAction disabled={!linkUrl.trim()} onClick={(event) => { event.preventDefault(); confirmLink(); }}>Ajouter le lien</AlertDialogAction></AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog></>
  );
}

function ToolButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className="flex size-8 items-center justify-center rounded border border-transparent text-slate-600 hover:border-slate-200 hover:bg-white hover:text-slate-950"
    >
      {children}
    </button>
  );
}

function Divider() {
  return <span className="mx-1 h-5 w-px bg-slate-200" />;
}
