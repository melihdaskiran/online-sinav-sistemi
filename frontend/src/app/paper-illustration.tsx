import { ClipboardList } from "lucide-react";

export function PaperIllustration() {
  return (
    <div className="paper-illustration" aria-hidden="true">
      <div className="orbit orbit-one" />
      <div className="orbit orbit-two" />
      <div className="orbit-point orbit-point-one" />
      <div className="orbit-point orbit-point-two" />
      <div className="sheet sheet-back" />
      <div className="sheet sheet-front">
        <span className="sheet-heading" /><span className="sheet-subheading" />
        <span className="sheet-row"><i /><b /></span>
        <span className="sheet-row"><i /><b /></span>
        <span className="sheet-row"><i /><b /></span>
      </div>
      <div className="paper-tile"><ClipboardList size={22} strokeWidth={1.75} /></div>
    </div>
  );
}
