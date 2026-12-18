import React, { useEffect, useState } from 'react';
import { ArrowUpLeft, Check, ChevronDown, ChevronUp, Eraser } from 'lucide-react';

interface DedupSettingsSectionProps {
  dedupEnabled: boolean;
  dedupNormalizeUrl: boolean;
  cleanupNormalizeUrl: boolean;
  onToggleDedup: () => void;
  onToggleDedupNormalize: () => void;
  onToggleCleanupNormalize: () => void;
}

type DemoScene = 'locate' | 'cleanup';
// Locate:  0 approach (open hand) -> 1 grab (closed fist lifts card) -> 2 drag into TwigDesk -> 3 drop & trim/compare URL -> 4 vanish & jump / keep 2
// Cleanup: 0 idle (arrow) -> 1 move to eraser -> 2 click eraser -> 3 trim/compare & check -> 4 sweep-vanish / keep 2
type DemoPhase = 0 | 1 | 2 | 3 | 4;

const LOCATE_DURATIONS: Record<DemoPhase, number> = {
  0: 740,
  1: 420,
  2: 900,
  3: 1100,
  4: 1900,
};

const CLEANUP_DURATIONS: Record<DemoPhase, number> = {
  0: 660,
  1: 660,
  2: 440,
  3: 1100,
  4: 1900,
};

type CursorKind = 'arrow' | 'grab' | 'grabbing';

const MacCursor: React.FC<{ kind: CursorKind; pressed?: boolean }> = ({ kind, pressed }) => {
  if (kind === 'grab') {
    return (
      <svg className="dedup-cursor-svg is-hand" width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M8.5 11.5V6.2C8.5 5.4 9.1 4.8 9.9 4.8C10.7 4.8 11.3 5.4 11.3 6.2V10.5M11.3 10.5V5.2C11.3 4.4 11.9 3.8 12.7 3.8C13.5 3.8 14.1 4.4 14.1 5.2V10.5M14.1 10.5V6.4C14.1 5.6 14.7 5 15.5 5C16.3 5 16.9 5.6 16.9 6.4V11.2M16.9 11.2V8.2C16.9 7.4 17.5 6.8 18.3 6.8C19.1 6.8 19.7 7.4 19.7 8.2V14.2C19.7 17.6 17.1 20.2 13.7 20.2H12.2C9.8 20.2 8.1 19 6.8 17.1L4.6 13.8C4.1 13.1 4.3 12.1 5 11.6C5.7 11.1 6.7 11.3 7.2 12L8.5 13.6V11.5Z"
          fill="#ffffff"
          stroke="#18181b"
          strokeWidth="1.65"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (kind === 'grabbing') {
    return (
      <svg className="dedup-cursor-svg is-grabbing" width="21" height="21" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M7.5 11.8V9.4C7.5 8.5 8.2 7.8 9.1 7.8C9.9 7.8 10.6 8.4 10.7 9.2C10.9 8.4 11.6 7.8 12.5 7.8C13.4 7.8 14.1 8.4 14.2 9.3C14.5 8.6 15.2 8.1 16 8.1C16.9 8.1 17.7 8.8 17.8 9.7C18.1 9.3 18.6 9 19.2 9C20.1 9 20.8 9.7 20.8 10.6V14.3C20.8 17.7 18.1 20.2 14.6 20.2H12.4C9.8 20.2 8 18.8 6.8 16.6L5.5 14.2C5.1 13.4 5.4 12.4 6.2 12C6.7 11.7 7.1 11.7 7.5 11.8Z"
          fill="#ffffff"
          stroke="#18181b"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path d="M10.7 9.3V12.2M14.2 9.4V12.2M17.7 9.8V12.3" stroke="#18181b" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg className={`dedup-cursor-svg ${pressed ? 'is-pressed' : ''}`} width="18" height="20" viewBox="0 0 18 20" fill="none" aria-hidden="true">
      <path
        d="M2.2 1.6L15.4 10.6L9.4 11.6L12.1 17.5L9.5 18.7L6.8 12.8L2.2 16.2V1.6Z"
        fill="#111113"
        stroke="#ffffff"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
};

export const DedupSettingsSection: React.FC<DedupSettingsSectionProps> = ({
  dedupEnabled,
  dedupNormalizeUrl,
  cleanupNormalizeUrl,
  onToggleDedup,
  onToggleDedupNormalize,
  onToggleCleanupNormalize,
}) => {
  const [scene, setScene] = useState<DemoScene>(() => (dedupEnabled ? 'locate' : 'cleanup'));
  const [demoOpen, setDemoOpen] = useState(true);
  const [phase, setPhase] = useState<DemoPhase>(0);

  const isSmart = scene === 'locate' ? dedupNormalizeUrl : cleanupNormalizeUrl;

  // Restart animation cleanly whenever the switch is toggled or scene changes
  useEffect(() => {
    if (!demoOpen) return;
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setPhase(4);
      return;
    }

    setPhase(0);
    let current: DemoPhase = 0;
    let timer: ReturnType<typeof setTimeout>;
    const durations = scene === 'locate' ? LOCATE_DURATIONS : CLEANUP_DURATIONS;

    const schedule = () => {
      timer = setTimeout(() => {
        current = ((current + 1) % 5) as DemoPhase;
        setPhase(current);
        schedule();
      }, durations[current]);
    };

    schedule();
    return () => clearTimeout(timer);
  }, [scene, isSmart, demoOpen]);

  const compareActive = phase >= 3;

  // Locate states
  const locateHovering = scene === 'locate' && phase === 0;
  const locateHolding = scene === 'locate' && (phase === 1 || phase === 2);
  const locateDraggingOver = scene === 'locate' && phase === 2;
  const locateRowOpen = scene === 'locate' && (phase === 3 || (phase === 4 && !isSmart));
  const locateVanishing = scene === 'locate' && isSmart && phase === 4;
  const locateMerged = scene === 'locate' && isSmart && phase === 4;
  const locateKeptDup = scene === 'locate' && !isSmart && phase === 4;

  // Cleanup states
  const eraserHover = scene === 'cleanup' && phase === 1;
  const eraserPressed = scene === 'cleanup' && phase === 2;
  const cleanupChecked = scene === 'cleanup' && isSmart && phase === 3;
  const cleanupVanishing = scene === 'cleanup' && isSmart && phase === 4;
  const cleanupKeptDup = scene === 'cleanup' && !isSmart && phase === 4;

  const cursorKind: CursorKind =
    scene === 'locate'
      ? phase === 1 || phase === 2
        ? 'grabbing'
        : phase === 0
          ? 'grab'
          : 'arrow'
      : 'arrow';

  return (
    <section className="opt-section" id="dedup">
      <h2 className="opt-section-title-lg">重复页面识别</h2>
      <div className="opt-card opt-card-visible">
        {/* 1. Auto-locate duplicate */}
        <div className="opt-row">
          <div>
            <div className="opt-row-title" id="dedup-label">重复链接自动定位</div>
            <div className="opt-row-desc" id="dedup-description">
              同一工作区打开重复页面时，关闭新标签并跳回已有页面
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={dedupEnabled}
            aria-labelledby="dedup-label"
            aria-describedby="dedup-description"
            className={`apple-switch ${dedupEnabled ? 'on' : ''}`}
            onClick={() => {
              onToggleDedup();
              if (!dedupEnabled) setScene('locate');
            }}
          />
        </div>

        {/* 2. Ignore URL Tracking Params (independent toggles per scenario) */}
        <div className="opt-row dedup-smart-row">
          <div className="dedup-smart-head">
            <div>
              <div className="opt-row-title">忽略 URL 追踪参数</div>
              <div className="opt-row-desc">
                对比重复页面时去掉 utm_*、from、spm 等后缀参数，可按场景独立开关
              </div>
            </div>

            <button
              type="button"
              className="dedup-demo-collapse-btn"
              aria-expanded={demoOpen}
              onClick={() => setDemoOpen((v) => !v)}
            >
              <span>{demoOpen ? '收起演示' : '效果演示'}</span>
              {demoOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            </button>
          </div>

          <div className="dedup-scope-list" role="group" aria-label="按场景控制是否忽略 URL 追踪参数">
            <div
              className={`dedup-scope-row ${demoOpen && scene === 'locate' ? 'is-previewing' : ''}`}
              onClick={() => {
                setScene('locate');
                setDemoOpen(true);
              }}
            >
              <div className="dedup-scope-info">
                <div className="dedup-scope-title-row">
                  <ArrowUpLeft size={13} className="dedup-scope-icon" aria-hidden="true" />
                  <span className="dedup-scope-title" id="dedup-ignore-locate-label">自动定位</span>
                  {!dedupEnabled && <span className="dedup-tab-badge">功能未开</span>}
                  {demoOpen && scene === 'locate' && (
                    <span className="dedup-preview-pill">演示中</span>
                  )}
                </div>
                <span className="dedup-scope-desc" id="dedup-ignore-locate-desc">
                  {dedupNormalizeUrl
                    ? '忽略后缀参数，视为同一页面并跳回'
                    : '严格按完整网址匹配，参数不同则保留两条'}
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-labelledby="dedup-ignore-locate-label"
                aria-describedby="dedup-ignore-locate-desc"
                aria-checked={dedupNormalizeUrl}
                className={`apple-switch ${dedupNormalizeUrl ? 'on' : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setScene('locate');
                  onToggleDedupNormalize();
                }}
              />
            </div>

            <div
              className={`dedup-scope-row ${demoOpen && scene === 'cleanup' ? 'is-previewing' : ''}`}
              onClick={() => {
                setScene('cleanup');
                setDemoOpen(true);
              }}
            >
              <div className="dedup-scope-info">
                <div className="dedup-scope-title-row">
                  <Eraser size={13} className="dedup-scope-icon" aria-hidden="true" />
                  <span className="dedup-scope-title" id="dedup-ignore-cleanup-label">噪音清理</span>
                  {demoOpen && scene === 'cleanup' && (
                    <span className="dedup-preview-pill">演示中</span>
                  )}
                </div>
                <span className="dedup-scope-desc" id="dedup-ignore-cleanup-desc">
                  {cleanupNormalizeUrl
                    ? '忽略后缀参数，视为重复标签并纳入清理'
                    : '严格按完整网址匹配，参数不同不计为重复'}
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-labelledby="dedup-ignore-cleanup-label"
                aria-describedby="dedup-ignore-cleanup-desc"
                aria-checked={cleanupNormalizeUrl}
                className={`apple-switch ${cleanupNormalizeUrl ? 'on' : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setScene('cleanup');
                  onToggleCleanupNormalize();
                }}
              />
            </div>
          </div>

          {/* Single-stage Real User Scenario Theater (Switches live with ON / OFF) */}
          {demoOpen && (
            <div className="dedup-theater-wrap">
              <div className="dedup-theater-caption">
                <span className="dedup-theater-scene-label">
                  {scene === 'locate' ? '自动定位演示' : '噪音清理演示'}
                </span>
                <span className={`dedup-state-tag ${isSmart ? 'is-on' : 'is-off'}`}>
                  {isSmart
                    ? scene === 'locate'
                      ? '开启效果：剪掉参数并跳回'
                      : '开启效果：剪掉参数并清理'
                    : scene === 'locate'
                      ? '关闭效果：参数不同，留 2 条'
                      : '关闭效果：参数不同，不清理'}
                </span>
              </div>
              <div
                key={`${scene}-${isSmart ? 'on' : 'off'}`}
                className={`dedup-theater is-scene-${scene} is-phase-${phase} ${
                  isSmart ? 'is-smart' : 'is-strict'
                }`}
                aria-hidden="true"
              >
              {/* Animated macOS Cursor Layer */}
              <div className="dedup-cursor-actor">
                {scene === 'locate' && (
                  <div
                    className={`dedup-drag-ghost ${locateHolding ? 'is-visible' : ''} ${
                      locateDraggingOver ? 'is-flying' : ''
                    }`}
                  >
                    <span className="dedup-mini-favicon" />
                    <div className="dedup-ghost-text">
                      <span className="dedup-ghost-title">周末露营攻略</span>
                      <span className="dedup-ghost-param">…/v/123?from=wx</span>
                    </div>
                  </div>
                )}
                <MacCursor kind={cursorKind} pressed={eraserPressed} />
                {eraserPressed && <span className="dedup-click-ripple" />}
              </div>

              {/* Left: Mini Browser Webpage */}
              <div className="dedup-browser-pane">
                <div className="dedup-pane-chrome">
                  <span className="dedup-chrome-dots">
                    <i />
                    <i />
                    <i />
                  </span>
                  <span className="dedup-chrome-bar">浏览器</span>
                </div>
                <div className="dedup-browser-body">
                  <div
                    className={`dedup-source-link ${locateHovering ? 'is-hover' : ''} ${
                      locateHolding ? 'is-lifted' : ''
                    }`}
                  >
                    <span className="dedup-mini-favicon" />
                    <div className="dedup-source-info">
                      <span className="dedup-mini-title">周末露营攻略</span>
                      <span className="dedup-mini-url">
                        <span>…/v/123</span>
                        <span className="dedup-url-param">?from=wx</span>
                      </span>
                    </div>
                  </div>
                  <div className="dedup-skeleton-lines">
                    <span style={{ width: '78%' }} />
                    <span style={{ width: '56%' }} />
                  </div>
                </div>
              </div>

              {/* Right: Mini TwigDesk Sidebar */}
              <div className={`dedup-sidebar-pane ${locateDraggingOver ? 'is-drop-zone' : ''}`}>
                <div className="dedup-mini-ws-head">
                  <span className="dedup-mini-ws-title">
                    <span className="dedup-mini-ws-dot" />
                    TwigDesk
                  </span>
                  <span
                    className={`dedup-mini-eraser ${eraserHover ? 'is-hover' : ''} ${
                      eraserPressed ? 'is-pressed' : ''
                    }`}
                  >
                    <Eraser size={11} />
                  </span>
                </div>

                <div className="dedup-mini-list">
                  {/* Existing Row 1 */}
                  <div className={`dedup-mini-row ${locateMerged ? 'is-located' : ''}`}>
                    <span className="dedup-mini-favicon" />
                    <div className="dedup-mini-text">
                      <span className="dedup-mini-title">周末露营攻略</span>
                      <span className="dedup-mini-url">
                        <span>…/v/123</span>
                        <span
                          className={`dedup-url-param ${
                            compareActive ? (isSmart ? 'is-trimmed' : 'is-diff') : ''
                          }`}
                        >
                          ?from=home
                        </span>
                      </span>
                    </div>
                    {locateMerged && <span className="dedup-mini-badge is-blue">已跳转</span>}
                  </div>

                  {/* Drop insertion guide line */}
                  {scene === 'locate' && (
                    <div className={`dedup-drop-line ${locateDraggingOver ? 'is-visible' : ''}`} />
                  )}

                  {/* Locate Scene Row 2: Dropped Duplicate */}
                  {scene === 'locate' && (
                    <div
                      className={`dedup-mini-row-slot ${
                        locateRowOpen ? 'is-open' : 'is-closed'
                      } ${locateVanishing ? 'is-vanishing' : ''}`}
                    >
                      <div className="dedup-mini-row-slot-inner">
                        <div
                          className={`dedup-mini-row ${
                            phase === 3 && isSmart ? 'is-merging' : ''
                          } ${locateKeptDup ? 'is-kept-dup is-shake' : ''}`}
                        >
                          <span className="dedup-mini-favicon" />
                          <div className="dedup-mini-text">
                            <span className="dedup-mini-title">周末露营攻略</span>
                            <span className="dedup-mini-url">
                              <span>…/v/123</span>
                              <span
                                className={`dedup-url-param ${
                                  compareActive ? (isSmart ? 'is-trimmed' : 'is-diff') : ''
                                }`}
                              >
                                ?from=wx
                              </span>
                            </span>
                          </div>
                          {phase === 3 && isSmart && (
                            <span className="dedup-mini-badge is-red">重复</span>
                          )}
                          {locateKeptDup && (
                            <span className="dedup-mini-badge is-amber">保留 2 条</span>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Cleanup Scene Row 2: Existing Duplicate */}
                  {scene === 'cleanup' && (
                    <div
                      className={`dedup-mini-row-slot ${
                        cleanupVanishing ? 'is-closed is-vanishing' : 'is-open'
                      }`}
                    >
                      <div className="dedup-mini-row-slot-inner">
                        <div
                          className={`dedup-mini-row ${
                            cleanupChecked ? 'is-checked-clean' : ''
                          } ${cleanupKeptDup ? 'is-kept-dup is-shake' : ''}`}
                        >
                          {cleanupChecked ? (
                            <span className="dedup-mini-check">
                              <Check size={10} />
                            </span>
                          ) : (
                            <span className="dedup-mini-favicon" />
                          )}
                          <div className="dedup-mini-text">
                            <span className="dedup-mini-title">周末露营攻略</span>
                            <span className="dedup-mini-url">
                              <span>…/v/123</span>
                              <span
                                className={`dedup-url-param ${
                                  compareActive ? (isSmart ? 'is-trimmed' : 'is-diff') : ''
                                }`}
                              >
                                ?from=wx
                              </span>
                            </span>
                          </div>
                          {cleanupChecked && (
                            <span className="dedup-mini-badge is-blue">清理</span>
                          )}
                          {cleanupKeptDup && (
                            <span className="dedup-mini-badge is-amber">未清理</span>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Context Row */}
                  <div className="dedup-mini-row is-context">
                    <span className="dedup-mini-favicon is-muted" />
                    <div className="dedup-mini-text">
                      <span className="dedup-mini-title">装备清单</span>
                      <span className="dedup-mini-url">
                        <span>xiaohongshu.com/9a2c</span>
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
