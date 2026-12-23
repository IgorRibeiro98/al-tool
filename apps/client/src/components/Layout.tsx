import React, { FC } from 'react';
import { SidebarProvider } from '@/components/ui/sidebar';
import { AppSidebar } from '@/components/AppSidebar';
import { AppHeader } from '@/components/AppHeader';
import { Outlet } from 'react-router-dom';

type LayoutProps = {
    children?: React.ReactNode;
    className?: string;
};

const LAYOUT_WRAPPER = 'min-h-screen flex w-full';
// `min-w-0`: sem isso o flex item tem `min-width:auto` (baseado no conteúdo) e uma tabela
// larga faz a coluna crescer além da viewport, gerando scroll horizontal na página inteira.
// Com min-w-0 a coluna encolhe e o scroll fica contido no container `overflow-x-auto` interno.
const CONTENT_COLUMN = 'flex-1 flex flex-col min-w-0';
const MAIN_CLASS = 'flex-1 p-6 min-w-0 outline-none';

export const Layout: FC<LayoutProps> = ({ children, className }) => {
    const content = (
        <div className={LAYOUT_WRAPPER + (className ? ` ${className}` : '')}>
            <AppSidebar />
            <div className={CONTENT_COLUMN}>
                <AppHeader />
                <main className={MAIN_CLASS} role="main" tabIndex={-1}>
                    {children ?? <Outlet />}
                </main>
            </div>
        </div>
    );

    return <SidebarProvider>{content}</SidebarProvider>;
};

export default Layout;
