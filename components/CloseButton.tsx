interface CloseButtonProps {
  label: string;
  onClick: () => void;
}

export default function CloseButton({ label, onClick }: CloseButtonProps) {
  return (
    <button type="button" className="close-btn" aria-label={label} title={label} onClick={onClick}>
      <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        <path d="m6 6 12 12M18 6 6 18" />
      </svg>
    </button>
  );
}
