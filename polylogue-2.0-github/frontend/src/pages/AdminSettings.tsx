import { useEffect, useState } from 'react'
import { api, type GlobalSettings } from '../api'
import { AdminGuard } from '../components/AdminGuard'
import { Icon } from '../components/Icon'
import { StepUpSheet } from '../components/StepUpSheet'
import { useSession } from '../state/session'
import { useToast } from '../state/toast'

export function AdminSettingsPage() {
  return (
    <AdminGuard pageName="全局设置">
      <AdminSettingsInner />
    </AdminGuard>
  )
}

function AdminSettingsInner() {
  const { user } = useSession()
  const toast = useToast()
  const isOwner = user?.role === 'owner'

  const [settings, setSettings] = useState<GlobalSettings | null>(null)
  const [defaultModel, setDefaultModel] = useState('')
  const [whitelistText, setWhitelistText] = useState('')
  const [complianceStrict, setComplianceStrict] = useState(false)
  const [highCostEnabled, setHighCostEnabled] = useState(false)
  const [stepUpOpen, setStepUpOpen] = useState(false)

  useEffect(() => {
    api.globalSettings().then((s) => {
      setSettings(s)
      setDefaultModel(s.default_model)
      setWhitelistText(s.egress_whitelist.join('\n'))
      setComplianceStrict(s.compliance_strict)
      setHighCostEnabled(s.high_cost_modes_enabled)
    }).catch((e) => toast((e as Error).message))
  }, [toast])

  return (
    <section className="view">
      <div className="page" style={{ maxWidth: 820 }}>
        <header className="page-head">
          <div>
            <h1>全局设置</h1>
            <p>团队级默认模型、容器出网白名单与合规护栏。仅主管理员可修改，修改需当场输入密码。</p>
          </div>
          {!isOwner && <span className="badge b-mute"><Icon name="lock" size={11} /> 授权管理员只读</span>}
        </header>

        {!settings ? (
          <div className="skeleton-card" />
        ) : (
          <div className="card panel-card">
            <div className="field">
              <label htmlFor="gs-model">团队默认模型</label>
              <input
                id="gs-model"
                className="input mono"
                value={defaultModel}
                disabled={!isOwner}
                onChange={(e) => setDefaultModel(e.target.value)}
                placeholder="例如：claude-sonnet-5-5"
              />
            </div>

            <div className="field">
              <label htmlFor="gs-wl">出网域名白名单（每行一个）</label>
              <textarea
                id="gs-wl"
                className="input mono"
                rows={4}
                value={whitelistText}
                disabled={!isOwner}
                onChange={(e) => setWhitelistText(e.target.value)}
              />
            </div>

            <label className="row" style={{ cursor: isOwner ? 'pointer' : 'default' }}>
              <input type="checkbox" checked={complianceStrict} disabled={!isOwner} onChange={(e) => setComplianceStrict(e.target.checked)} />
              <span>启用严格合规模式（禁止未验证合并与未脱敏外传）</span>
            </label>

            <label className="row" style={{ cursor: isOwner ? 'pointer' : 'default' }}>
              <input type="checkbox" checked={highCostEnabled} disabled={!isOwner} onChange={(e) => setHighCostEnabled(e.target.checked)} />
              <span>允许启用高开销自治/深度研究模式</span>
            </label>

            {isOwner && (
              <div className="row" style={{ marginTop: 6 }}>
                <span className="sp" />
                <button className="btn btn-pri" onClick={() => setStepUpOpen(true)}>
                  <Icon name="shield" size={14} />保存全局设置
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <StepUpSheet
        open={stepUpOpen}
        title="保存全局设置"
        description="修改团队全局设置将对所有成员与房间生效。请输入当前密码确认。"
        confirmLabel="验证并保存"
        onCancel={() => setStepUpOpen(false)}
        onConfirm={async (pw) => {
          const updated = await api.updateGlobalSettings({
            default_model: defaultModel.trim(),
            egress_whitelist: whitelistText.split(/\r?\n/).map((x) => x.trim()).filter(Boolean),
            compliance_strict: complianceStrict,
            high_cost_modes_enabled: highCostEnabled,
            confirm_password: pw,
          })
          setSettings(updated)
          setStepUpOpen(false)
          toast('全局设置已保存')
        }}
      />
    </section>
  )
}
