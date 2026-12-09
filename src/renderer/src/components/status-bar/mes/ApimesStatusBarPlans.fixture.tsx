import { defineFixture } from '../../../component-fixtures/component-fixture'
import { ApimesPlanSegments, apimesPlanSegments } from './ApimesStatusBarPlans'
import { fixtureApimesUsage } from './apimes-plan-fixture-usage'
import { ApimesUsagePanelBody } from './ApimesStatusBarUsage'

const usage = fixtureApimesUsage(Date.now())
const plans = apimesPlanSegments(usage)

export const fourPlans = defineFixture({
  width: 960,
  render: () => (
    <div className="flex flex-col gap-2 bg-background p-3 text-[11px] text-muted-foreground">
      <ApimesPlanSegments plans={plans} display="used" />
      <ApimesPlanSegments plans={plans} display="remaining" />
    </div>
  )
})

export const usagePanel = defineFixture({
  width: 400,
  render: () => (
    <div className="w-[22rem] rounded-md border border-border bg-popover text-popover-foreground shadow-md">
      <ApimesUsagePanelBody usage={usage} onOpenSettings={() => {}} />
    </div>
  )
})
