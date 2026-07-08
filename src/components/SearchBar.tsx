import { Search, SlidersHorizontal } from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";

export function SearchBar({ placeholder = "Search creators, content, or campaigns" }: { placeholder?: string }) {
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const submit = (e?: React.FormEvent) => {
    e?.preventDefault();
    navigate({ to: "/search", search: { q: q.trim() } });
  };
  return (
    <form onSubmit={submit} className="flex items-center gap-3 rounded-2xl bg-surface px-4 py-3.5">
      <Search className="h-5 w-5 text-muted-foreground" />
      <input
        type="text"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onFocus={() => navigate({ to: "/search", search: { q: "" } })}
        placeholder={placeholder}
        className="flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
      />
      <button type="button" aria-label="Filters" className="border-l border-border pl-3 text-muted-foreground">
        <SlidersHorizontal className="h-5 w-5" />
      </button>
    </form>
  );
}
