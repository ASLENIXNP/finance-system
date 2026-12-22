-- Idempotent core chart required by transactional journal posting.
INSERT INTO chart_of_accounts (code,name,account_type,sub_type,normal_balance,is_system,is_active) VALUES
('1010','Cash in Hand','Asset','Cash & Bank','Debit',true,true),
('1020','Global IME Bank (Main Account)','Asset','Cash & Bank','Debit',true,true),
('1100','Accounts Receivable (Debtors)','Asset','Current Asset','Debit',true,true),
('1200','Input VAT Receivable','Asset','Duties & Taxes','Debit',true,true),
('2010','Accounts Payable (Creditors)','Liability','Current Liability','Credit',true,true),
('2100','Output VAT Payable','Liability','Duties & Taxes','Credit',true,true),
('2110','TDS Payable to IRD','Liability','Duties & Taxes','Credit',true,true),
('2120','Salaries & Payroll Payable','Liability','Current Liability','Credit',true,true),
('3010','Owners Capital','Equity','Equity','Credit',true,true),
('3020','Retained Earnings','Equity','Equity','Credit',true,true),
('4010','IT & Software Development Revenue','Revenue','Operating Revenue','Credit',true,true),
('4900','Other Income','Revenue','Other Income','Credit',true,true),
('5010','Staff Salaries & Wages','Expense','Payroll Expense','Debit',true,true),
('5060','Professional & Legal Fees','Expense','Administrative Expense','Debit',true,true)
ON CONFLICT (code) DO NOTHING;
