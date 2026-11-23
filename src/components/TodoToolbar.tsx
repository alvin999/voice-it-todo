import { Search, X } from 'lucide-react';
import type { FilterType } from '../types';

export interface TodoToolbarProps {
  filter: FilterType;
  onFilterChange: (filter: FilterType) => void;
  totalCount: number;
  activeCount: number;
  searchQuery: string;
  onSearchChange: (query: string) => void;
}

export function TodoToolbar({
  filter,
  onFilterChange,
  totalCount,
  activeCount,
  searchQuery,
  onSearchChange,
}: TodoToolbarProps) {
  return (
    <div className="toolbar">
      <div className="filter-tabs" role="tablist">
        <button
          type="button"
          className={`filter-tab ${filter === 'all' ? 'is-active' : ''}`}
          onClick={() => onFilterChange('all')}
        >
          全部 ({totalCount})
        </button>
        <button
          type="button"
          className={`filter-tab ${filter === 'active' ? 'is-active' : ''}`}
          onClick={() => onFilterChange('active')}
        >
          進行中 ({activeCount})
        </button>
        <button
          type="button"
          className={`filter-tab ${filter === 'completed' ? 'is-active' : ''}`}
          onClick={() => onFilterChange('completed')}
        >
          已完成 ({totalCount - activeCount})
        </button>
      </div>

      <div className="search-box">
        <Search size={15} color="#8b9098" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="搜尋標題、脈絡或逐字稿..."
        />
        {searchQuery && (
          <button
            type="button"
            className="icon-btn"
            style={{ width: 22, height: 22 }}
            onClick={() => onSearchChange('')}
            aria-label="清除搜尋"
          >
            <X size={13} />
          </button>
        )}
      </div>
    </div>
  );
}
