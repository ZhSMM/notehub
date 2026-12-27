/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 应用设置的状态仓库。
 *
 * 【设置为什么是"全局"的】
 *   设置不属于任何一个笔记库——换库之后"回收站保留 30 天"还是 30 天，
 *   所以它存在后端的 `%APPDATA%/com.notehub.desktop/settings.json` 里，
 *   而不是某个库的目录里。
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * - `settings`：当前设置（从后端读来的）；
 * - `loaded`：有没有读到过。没读到之前设置面板显示"加载中"，
 *   而不是显示一片 0（0 在"永不清理"的语义里是有意义的值，不能拿它当"没加载"）。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * get_settings / set_settings / purge_expired_trash
 * ============================================================================
 */

import { create } from 'zustand';
import * as api from '../api/client';
import type { SettingsDto } from '../api/types';
import { useUiStore } from './uiStore';

interface SettingsState {
  /** 当前设置；还没加载时是 null */
  settings: SettingsDto | null;
  /** 是否已经读过一次 */
  loaded: boolean;
  /** 正在保存 */
  saving: boolean;

  /** 从后端读一次设置 */
  load: () => Promise<void>;
  /** 改设置并落盘 */
  update: (patch: { trashRetentionDays?: number; writeBackIds?: boolean }) => Promise<void>;
  /** 立刻清理过期的回收站条目 */
  purgeNow: () => Promise<number>;
}

export const useSettingsStore = create<SettingsState>()((set, get) => ({
  settings: null,
  loaded: false,
  saving: false,

  load: async () => {
    try {
      const settings = await api.getSettings();
      set({ settings, loaded: true });
    } catch (error) {
      useUiStore
        .getState()
        .pushToast(error instanceof Error ? error.message : '读取设置失败', 'error');
      // 读失败也要标记成"加载过了"，否则面板会一直显示"加载中"
      set({ loaded: true });
    }
  },

  update: async (patch) => {
    set({ saving: true });
    try {
      const settings = await api.setSettings(patch.trashRetentionDays, patch.writeBackIds);
      set({ settings });
      useUiStore.getState().pushToast('设置已保存', 'success');
    } catch (error) {
      useUiStore
        .getState()
        .pushToast(error instanceof Error ? error.message : '保存设置失败', 'error');
    } finally {
      set({ saving: false });
    }
  },

  purgeNow: async () => {
    try {
      const removed = await api.purgeExpiredTrash();
      const days = get().settings?.trashRetentionDays ?? 0;
      useUiStore
        .getState()
        .pushToast(
          removed > 0
            ? `已清理 ${removed} 个超过 ${days} 天的回收站条目`
            : '没有超过保留期的条目',
          'success',
        );
      return removed;
    } catch (error) {
      useUiStore
        .getState()
        .pushToast(error instanceof Error ? error.message : '清理失败', 'error');
      return 0;
    }
  },
}));
