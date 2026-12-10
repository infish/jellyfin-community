import { useEffect, useState } from 'react';

import { householdFeaturesEnabled } from './clientCompatibility';
import { subscribeReportsSummary } from './reportsSummary';

export interface ReportsSummary {
    unread: number;
    open: number | null;
}

export function useReportsSummary(enabled = true): ReportsSummary {
    const [summary, setSummary] = useState<ReportsSummary>({ unread: 0, open: null });
    useEffect(() => {
        if (!enabled || !householdFeaturesEnabled()) return;
        return subscribeReportsSummary(setSummary);
    }, [enabled]);
    return summary;
}
