import Button from '@mui/material/Button/Button';
import Tooltip from '@mui/material/Tooltip';
import React, { type FC, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';

interface CommunityNavLinkProps {
    to: string
    label: string
    icon: ReactNode
    /** Shows only the icon, with the name as a tooltip, to save room in the top bar. */
    compact: boolean
    /** Longer name for screen readers, such as one with a count. */
    description?: string
}

const COMPACT_STYLE = { minWidth: 0, '& .MuiButton-startIcon': { margin: 0 } };

const CommunityNavLink: FC<CommunityNavLinkProps> = ({ to, label, icon, compact, description }) => {
    const isCurrent = useLocation().pathname === to;

    return (
        <Tooltip title={compact ? label : ''}>
            <Button
                variant='text'
                color={isCurrent ? 'primary' : 'inherit'}
                startIcon={icon}
                component={Link}
                to={to}
                aria-current={isCurrent ? 'page' : undefined}
                aria-label={description || (compact ? label : undefined)}
                sx={compact ? COMPACT_STYLE : undefined}
            >
                {!compact && label}
            </Button>
        </Tooltip>
    );
};

export default CommunityNavLink;
