import { FolderSimpleIcon } from '@phosphor-icons/react/FolderSimple';
import { ChevronRight } from 'lucide-react';

export function WorkspaceFolder({ open }: { open: boolean }) {
  return (
    <>
      <span className="disclosure-chevron" data-open={open} aria-hidden="true">
        <ChevronRight size={14} />
      </span>
      <svg className="ws-folder" viewBox="0 0 256 256" width="20" height="20" aria-hidden="true">
        <FolderSimpleIcon className="ws-folder-back" size={256} weight="fill" />
        <rect className="ws-folder-paper" x="45" y="102" width="142" height="104" rx="14" />
        <rect className="ws-folder-cover" x="24" y="88" width="208" height="128" rx="19" fill="currentColor" />
      </svg>
    </>
  );
}
