import { useEffect, useMemo, useState } from 'react'
import { ws, type Agent, type AgentHealth, type AgentInput, type AgentTestResult, type ChannelKind, type ProviderPreset } from '../api'
import { MODALITY_NAME } from '../api/fileKinds'
import { useToast } from '../state/toast'
import { useWorkspace } from '../state/workspace'
import { Avatar } from './Avatar'
import { Icon } from './Icon'

export const HEALTH: Record<AgentHealth, { label: string; tone: 'ok' | 'bad' | 'warn' | 'mute' }> = {
  unknown: { label: '未测试', tone: 'mute' },
  ok: { label: '健康', tone: 'ok' },
  invalid_key: { label: '密钥无效', tone: 'bad' },
  model_unavailable: { label: '模型不可用', tone: 'bad' },
  quota: { label: '余额不足', tone: 'warn' },
  rate_limited: { label: '被限流', tone: 'warn' },
  network: { label: '连不上', tone: 'bad' },
}

const TEST_HINT: Partial<Record<AgentHealth, string>> = {
  invalid_key: '检查密钥是否完整、是否过期。更换密钥后再测试。',
  model_unavailable: '确认模型 ID 拼写正确，以及该密钥拥有访问权限。',
  quota: '到服务商后台充值或提高用量上限。',
  rate_limited: '稍等一分钟再试，或在服务商后台提高速率上限。',
  network: '检查 API 地址或网络代理配置。',
}

interface Props {
  agent?: Agent
  onClose(): void
  onSaved?(a: Agent): void
}

export function AgentForm({ agent, onClose, onSaved }: Props) {
  const { presets, refreshAgents } = useWorkspace()
  const toast = useToast()
  const editing = !!agent
  const [name, setName] = useState(agent?.name ?? '')
  const [role, setRole] = useState(agent?.role ?? '')
  const [providerId, setProviderId] = useState(agent?.provider_id ?? 'anthropic')
  const preset: ProviderPreset | undefined = presets.find((p) => p.id === providerId)
  const [baseUrl, setBaseUrl] = useState(agent?.base_url ?? '')
  const [model, setModel] = useState(agent?.model ?? '')
  const [customModel, setCustomModel] = useState(false)
  const [shared, setShared] = useState(agent?.shared ?? true)
  const [monthlyBudget, setMonthlyBudget] = useState(agent?.monthly_budget_cny != null ? String(agent.monthly_budget_cny) : '')
  const [tagsText, setTagsText] = useState((agent?.tags ?? []).join('，'))
  const [key, setKey] = useState('')
  const [replacing, setReplacing] = useState(!editing)
  const [reveal, setReveal] = useState(false)
  const [test, setTest] = useState<AgentTestResult | null>(null)
  const [testing, setTesting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const [touched, setTouched] = useState(editing)
  useEffect(() => {
    if (!preset || touched) return
    setBaseUrl(preset.base_url ?? '')
    setModel(preset.models[0]?.id ?? '')
    setCustomModel(!preset.models.length)
  }, [preset, touched])
  useEffect(() => { if (agent && preset && !preset.models.some((m) => m.id === agent.model)) setCustomModel(true) }, [agent, preset])

  const channel: ChannelKind = preset?.channel ?? 'compatible'
  const availablePresets = useMemo(() => presets.filter((p) => p.channel !== 'cli'), [presets])
  const needsKey = preset?.needs_key !== false
  const caps = test?.capabilities ?? agent?.capabilities ?? null

  function pickProvider(id: string) {
    setTouched(false)
    setProviderId(id)
    setTest(null)
  }

  async function runTest() {
    setTesting(true)
    setTest(null)
    try {
      const r = await ws.testAgent({
        provider_id: providerId, channel, base_url: baseUrl.trim(), model: model.trim(),
        api_key: replacing && key.trim() ? key.trim() : undefined, agent_id: agent?.id,
      })
      setTest(r)
      if (agent && !(replacing && key.trim())) refreshAgents().catch(() => {})
    } catch (e) { setTest({ status: 'network', message: (e as Error).message, latency_ms: null, capabilities: null }) }
    finally { setTesting(false) }
  }

  async function save() {
    setError('')
    if (!name.trim()) return setError('请填写 Agent 名称，例如“Claude 架构师”')
    if (!model.trim()) return setError('请填写模型 ID')
    if (!/^https?:\/\//.test(baseUrl.trim())) return setError('API Base URL 要以 https:// 开头')
    if (!editing && needsKey && !key.trim()) return setError('请填写 API Key')
    const budgetVal = monthlyBudget.trim() === '' ? null : Number(monthlyBudget)
    if (budgetVal !== null && (Number.isNaN(budgetVal) || budgetVal < 0)) return setError('月度额度上限必须是非负数字')
    const tags = tagsText.split(/[,，、\s]+/).map((s) => s.trim()).filter(Boolean).slice(0, 6)
    setBusy(true)
    try {
      const fields: Omit<AgentInput, 'api_key'> = {
        name: name.trim(), role: role.trim(), provider_id: providerId, channel, base_url: baseUrl.trim(),
        model: model.trim(), shared, monthly_budget_cny: budgetVal, tags,
      }
      let saved: Agent
      if (agent) {
        saved = await ws.updateAgent(agent.id, fields)
        if (replacing && key.trim()) saved = await ws.rotateAgentKey(agent.id, key.trim())
      } else {
        saved = await ws.createAgent({ ...fields, api_key: needsKey ? key.trim() : undefined })
      }
      setKey('')
      setReplacing(false)
      await refreshAgents()
      toast(`${saved.name} 已保存`)
      onSaved?.(saved)
      onClose()
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }

  return (
    <div className="scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="sheet agent-sheet" role="dialog" aria-modal="true" aria-labelledby="agent-form-title">
        <div className="sheet-head">
          <div className="row" style={{ gap: 10 }}>
            {agent ? <Avatar name={agent.name} short={agent.short} color={agent.color} kind="ai" /> : <span className="glyph-box"><Icon name="agent" /></span>}
            <h2 id="agent-form-title">{editing ? `配置 ${agent!.name}` : '接入新 Agent'}</h2>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="x" /></button>
        </div>

        <div className="sheet-body form-sections">
          <section>
            <h3 className="form-h">基本信息与归属</h3>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="ag-name">Agent 名称</label>
                <input id="ag-name" className="input" value={name} maxLength={24} placeholder="例如：Claude Opus / Codex" onChange={(e) => setName(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="ag-budget">月度额度上限（¥ CNY，可选）</label>
                <input id="ag-budget" className="input mono" value={monthlyBudget} placeholder="例如：500（留空不限）" onChange={(e) => setMonthlyBudget(e.target.value)} />
              </div>
              <div className="field full">
                <label htmlFor="ag-tags">能力标签（空格或逗号分隔）</label>
                <input id="ag-tags" className="input" value={tagsText} placeholder="架构规划，Go，代码审查" onChange={(e) => setTagsText(e.target.value)} />
              </div>
              <div className="field full">
                <label className="check-line">
                  <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
                  允许队友在合作房间中看到并调用（调用费用记在我名下，密钥绝不外泄）
                </label>
              </div>
              <div className="field full">
                <label htmlFor="ag-role">角色说明（系统提示）</label>
                <textarea id="ag-role" className="textarea" style={{ minHeight: 84 }} value={role}
                  placeholder="它负责什么、怎么做、不做什么。例如：只检查数字和引用是否准确，不改写文字。"
                  onChange={(e) => setRole(e.target.value)} />
              </div>
            </div>
          </section>

          <section>
            <h3 className="form-h">模型与密钥配置</h3>
            <div className="field">
              <label>提供商</label>
              <div className="provider-pick" role="radiogroup">
                {availablePresets.map((p) => (
                  <button key={p.id} type="button" role="radio" aria-checked={p.id === providerId} className="prov-btn" onClick={() => pickProvider(p.id)}>
                    <b>{p.label}</b>
                    {p.channel === 'apikey_fan' && <small>中转站</small>}
                    {p.channel === 'compatible' && <small>兼容 API</small>}
                  </button>
                ))}
              </div>
            </div>
            <div className="form-grid" style={{ marginTop: 12 }}>
              <div className="field full">
                <label htmlFor="ag-url">API Base URL</label>
                <input id="ag-url" className="input mono" value={baseUrl} spellCheck={false} placeholder="https://api.example.com/v1"
                  onChange={(e) => { setTouched(true); setBaseUrl(e.target.value) }} />
              </div>
              <div className="field full">
                <label htmlFor="ag-model">模型 ID</label>
                {preset?.models.length && !customModel ? (
                  <div className="row">
                    <select id="ag-model" className="select" value={model} onChange={(e) => { setTouched(true); setModel(e.target.value); setTest(null) }}>
                      {preset.models.map((m) => <option key={m.id} value={m.id}>{m.label}（{m.id}）</option>)}
                    </select>
                    <button type="button" className="btn btn-quiet sm" onClick={() => setCustomModel(true)}>手动输入</button>
                  </div>
                ) : (
                  <div className="row">
                    <input id="ag-model" className="input mono" value={model} spellCheck={false} placeholder="例如 claude-sonnet-4-5"
                      onChange={(e) => { setTouched(true); setModel(e.target.value); setTest(null) }} />
                    {!!preset?.models.length && <button type="button" className="btn btn-quiet sm" onClick={() => setCustomModel(false)}>从列表选</button>}
                  </div>
                )}
              </div>
              <div className="field full">
                <label htmlFor="ag-key">API Key</label>
                {!needsKey ? <p className="faint" style={{ fontSize: 12 }}>该渠道无需密钥。</p>
                  : editing && !replacing ? (
                    <div className="key-saved">
                      <Icon name="lock" size={14} />
                      {agent!.credential.configured ? <><b>已加密保存</b><span className="mono">{agent!.credential.hint}</span></> : <b style={{ color: 'var(--warn)' }}>未配置密钥</b>}
                      <button type="button" className="btn btn-quiet sm" style={{ marginLeft: 'auto' }} onClick={() => { setReplacing(true); setKey('') }}>更换密钥</button>
                    </div>
                  ) : (
                    <div className="row">
                      <input id="ag-key" className="input mono" type={reveal ? 'text' : 'password'} value={key} autoComplete="off" spellCheck={false}
                        placeholder={editing ? '粘贴新密钥替换原密钥' : 'sk-…'} onChange={(e) => setKey(e.target.value)} />
                      <button type="button" className="btn btn-quiet sm" onClick={() => setReveal((r) => !r)}>{reveal ? '隐藏' : '显示'}</button>
                      {editing && <button type="button" className="btn btn-quiet sm" onClick={() => { setReplacing(false); setKey('') }}>取消</button>}
                    </div>
                  )}
              </div>
            </div>
          </section>

          <section>
            <div className="row">
              <button type="button" className="btn btn-quiet sm" onClick={runTest} disabled={testing || !model.trim()}>
                <Icon name="pulse" size={13} />{testing ? '测试中…' : '测试连接'}
              </button>
              {test && (
                <span className={`badge ${HEALTH[test.status].tone === 'ok' ? 'b-ok' : HEALTH[test.status].tone === 'warn' ? 'b-warn' : 'b-red'}`}>
                  {HEALTH[test.status].label} · {test.message}{test.latency_ms ? ` (${test.latency_ms}ms)` : ''}
                </span>
              )}
            </div>
            {test && TEST_HINT[test.status] && <p className="faint" style={{ fontSize: 11.5, marginTop: 6 }}>{TEST_HINT[test.status]}</p>}
            {caps && (
              <div className="tags" style={{ marginTop: 8 }}>
                <span className="faint" style={{ fontSize: 11 }}>支持模态：</span>
                {caps.input.map((m) => <span key={m} className="tag">{MODALITY_NAME[m]}</span>)}
              </div>
            )}
          </section>
          {error && <p className="error-text" role="alert">{error}</p>}
        </div>

        <div className="sheet-foot">
          <span className="faint" style={{ fontSize: 12 }}>密钥在后端加密保存，不会暴露给队友。</span>
          <div className="row">
            <button className="btn btn-quiet" onClick={onClose}>取消</button>
            <button className="btn btn-pri" onClick={save} disabled={busy}>{busy ? '保存中…' : '保存'}</button>
          </div>
        </div>
      </div>
    </div>
  )
}
