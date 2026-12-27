/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 设置面板：顶栏「设置」按钮打开的浮层。
 *
 * 【现在能改什么】
 *   - 回收站保留期（多少天之后自动清理；0 = 永不自动清理）；
 *   - 是否把 UUID 回写进用户文件；
 *   - 一个「立即清理」的按钮（手动触发一次过期清理）。
 *
 * 【为什么保留期要用"预设选项"而不是自由输入】
 *   自由输入数字的话，用户很容易打出 0 或 1 天——
 *   那等于"刚删就被清掉"，和用户以为的"回收站"完全不是一回事。
 *   所以这里给几个预设（7 / 30 / 90 天 / 永不），让人一眼看懂后果。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * get_settings / set_settings / purge_expired_trash
 * ============================================================================
 */

import { useEffect } from 'react';
import { Settings as SettingsIcon, X } from 'lucide-react';
import { useSettingsStore } from '../../store/settingsStore';
import { useUiStore } from '../../store/uiStore';

/** 保留期的预设选项 */
const RETENTION_OPTIONS: Array<{ days: number; label: string; hint: string }> = [
  { days: 7, label: '7 天', hint: '适合把回收站当"临时暂存"' },
  { days: 30, label: '30 天', hint: '默认：一个月内都能找回来' },
  { days: 90, label: '90 天', hint: '适合很少翻回收站的人' },
  { days: 0, label: '永不', hint: '只能手动点「清空回收站」' },
];

export function SettingsPanel() {
  const isOpen = useUiStore((state) => state.isSettingsOpen);
  const setSettingsOpen = useUiStore((state) => state.setSettingsOpen);

  const settings = useSettingsStore((state) => state.settings);
  const loaded = useSettingsStore((state) => state.loaded);
  const saving = useSettingsStore((state) => state.saving);
  const load = useSettingsStore((state) => state.load);
  const update = useSettingsStore((state) => state.update);
  const purgeNow = useSettingsStore((state) => state.purgeNow);

  // 第一次打开时读一次设置
  useEffect(() => {
    if (isOpen && !loaded) {
      void load();
    }
  }, [isOpen, loaded, load]);

  if (!isOpen) {
    return null;
  }

  const retention = settings?.trashRetentionDays ?? 30;

  return (
    <div className="modal-backdrop" onClick={() => setSettingsOpen(false)}>
      <div className="modal" onClick={(event) => event.stopPropagation()}>
        <header className="modal__header">
          <span className="modal__title">
            <SettingsIcon size={15} aria-hidden="true" />
            设置
          </span>
          <button
            type="button"
            className="modal__close"
            title="关闭"
            onClick={() => setSettingsOpen(false)}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </header>

        <div className="modal__body">
          {!loaded ? (
            <p className="settings-panel__loading">正在加载设置…</p>
          ) : (
            <>
              <section className="settings-group">
                <h3 className="settings-group__title">回收站</h3>
                <p className="settings-group__desc">
                  删除的笔记会先进回收站。超过下面的天数之后，
                  它们会在**下次打开笔记库时**被自动清理（物理删除，不可恢复）。
                </p>
                <div className="settings-group__options">
                  {RETENTION_OPTIONS.map((option) => (
                    <button
                      key={option.days}
                      type="button"
                      className={`settings-option${
                        retention === option.days ? ' settings-option--active' : ''
                      }`}
                      disabled={saving}
                      title={option.hint}
                      onClick={() => void update({ trashRetentionDays: option.days })}
                    >
                      <span className="settings-option__label">{option.label}</span>
                      <span className="settings-option__hint">{option.hint}</span>
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="settings-action"
                  disabled={saving || retention === 0}
                  onClick={() => void purgeNow()}
                >
                  立即清理过期条目
                </button>
                {retention === 0 && (
                  <p className="settings-group__note">
                    保留期是「永不」，所以现在没有"过期"条目可清理。
                  </p>
                )}
              </section>

              <section className="settings-group">
                <h3 className="settings-group__title">笔记 ID</h3>
                <label className="settings-switch">
                  <input
                    type="checkbox"
                    checked={settings?.writeBackIds ?? true}
                    disabled={saving}
                    onChange={(event) => void update({ writeBackIds: event.target.checked })}
                  />
                  <span>
                    把 UUID 回写进笔记文件
                    <span className="settings-switch__hint">
                      打开后，外部新建的文件也会被写入稳定的 ID，
                      重命名时双链、书签才不会失效。
                    </span>
                  </span>
                </label>
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
