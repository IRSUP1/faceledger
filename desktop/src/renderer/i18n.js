/* Bangla / English strings. t('key', {vars}) — falls back to English, then the key. */
(function (root) {
  'use strict';
  const en = {
    app_name: 'FaceLedger',
    // activation / setup / login
    act_title: 'Activate this PC', act_intro: 'Enter the shop code and activation key from your FaceLedger provider.',
    act_code: 'Shop code', act_key: 'Activation key', act_pc: 'Name for this PC', act_btn: 'Activate', act_working: 'Activating…',
    act_server: 'Server', setup_title: 'Create the owner account', setup_intro: 'The owner can add staff, change settings and see reports. Choose a PIN you will remember.',
    your_name: 'Your name', pin: 'PIN (4–8 digits)', pin_confirm: 'Repeat PIN', pin_mismatch: 'PINs do not match', create: 'Create',
    login_title: 'Who is using the counter?', login_pin: 'Enter PIN', login_btn: 'Log in', locked_title: 'Screen locked', unlock: 'Unlock', switch_user: 'Switch user',
    // top bar & nav
    nav_counter: 'Counter', nav_customers: 'Customers', nav_reports: 'Reports', nav_settings: 'Settings',
    lock: 'Lock', logout: 'Log out', role_owner: 'Owner', role_manager: 'Manager', role_cashier: 'Cashier',
    sync_ok: 'Synced {ago}', sync_syncing: 'Syncing…', sync_offline: 'Offline — {n} waiting', sync_error: 'Sync problem', sync_revoked: 'PC removed', sync_idle: 'Not synced yet',
    lic_grace: 'Subscription: renew within {n} days', lic_readonly: 'Subscription expired — sales are paused', lic_offline_soon: 'Connect to the internet soon to keep FaceLedger running',
    lic_suspended: 'Account suspended — contact your provider', lic_revoked: 'This PC was removed from the shop account', lic_days: '{n} days left',
    clock_wrong: 'This PC’s clock is wrong by {n} minutes. Please fix the date & time.',
    update_ready: 'Version {v} is ready.', restart_update: 'Restart to update',
    // counter
    cam_off: 'No camera set up', cam_off_hint: 'Go to Settings → Cameras to add a USB webcam or a CCTV/IP camera.',
    cam_connecting: 'Connecting…', cam_error: 'Camera problem — retrying', models_loading: 'Loading face recognition…', models_failed: 'Face recognition could not start',
    faces_in_view: '{n} in view', arrivals: 'Arrivals today', arrivals_empty: 'Recognised customers appear here as they walk in.',
    new_face: 'New face — not registered', register: 'Register', dismiss: 'Dismiss',
    waiting: 'Waiting for a customer…', waiting_hint: 'When a registered customer is recognised, their dues and history appear here automatically.',
    recognised: 'Recognised by camera', amount_due: 'Amount due', advance: 'Advance / credit', no_dues: 'No dues',
    visits: '{n} visits', last_seen: 'last seen {ago}', never: 'never', no_face: 'No face saved — the camera cannot recognise this customer yet.',
    new_sale: 'New sale', receive_payment: 'Receive payment', add_face: 'Add face', edit: 'Edit', more: 'More', sms_reminder: 'SMS reminder',
    adjust_due: 'Adjust due', remove_face: 'Remove face data', delete_customer: 'Delete customer', print_statement: 'Print statement',
    usually_buys: 'Usually buys', history: 'History', no_purchases: 'No purchases yet.', no_tx: 'No transactions yet.',
    col_date: 'Date', col_details: 'Details', col_bill: 'Bill', col_paid: 'Paid', col_change: 'Due ±', col_staff: 'Staff',
    tx_payment: 'Payment received', tx_adjust: 'Due adjustment', tx_void: 'Cancelled', voided: 'cancelled', cancel_entry: 'Cancel entry', print: 'Print', reprint: 'Reprint',
    // customers
    search: 'Search name or phone…', with_dues: 'With dues', add_customer: '+ Add customer', customers_count: '{n} customers', owing: '{n} owe money',
    total_outstanding: 'Total outstanding', sort_due: 'Highest due', sort_name: 'Name', sort_recent: 'Recent visit', no_matches: 'No matches.',
    no_customers: 'No customers yet. Start a camera — new faces will prompt you to register them.', select_customer: 'Select a customer to see their account.',
    // dialogs
    cancel: 'Cancel', save: 'Save', close: 'Close', confirm: 'Confirm', yes: 'Yes', no: 'No', required: 'Required',
    reg_title: 'Register customer', samples: 'Face samples', sample_hint: 'Ask the customer to look at the camera and slowly turn their head a little. Samples are taken automatically.',
    q_too_small: 'Come closer to the camera', q_low_confidence: 'Face not clear', q_turned_away: 'Look at the camera', q_tilted: 'Hold head straight', q_cut_off: 'Move into the middle', q_no_face: 'No face in view',
    attach_to: 'Attach this face to', new_customer: 'A new customer', name: 'Name', phone: 'Mobile number', notes: 'Notes', notes_ph: 'e.g. house on Road 4, buys monthly',
    opening_due: 'Already owes (opening due)', consent: 'The customer agreed to have their face saved so the shop can look up their account.',
    consent_needed: 'Please confirm the customer agreed.', need_samples: 'Capture at least 3 good face samples first.', name_needed: 'Name is required.',
    add_face_title: 'Add face samples — {name}', set_photo: 'Also use as profile photo', face_only_one: 'Only {name} should be in front of the camera.',
    sale_title: 'New sale — {name}', item: 'Item', qty: 'Qty', unit_price: 'Unit price', add_item: '+ Add item', total: 'Total', paid_now: 'Paid now', full: 'Full', none: 'None',
    added_to_due: 'Added to due', note: 'Note', method: 'Method', m_cash: 'Cash', m_bkash: 'bKash', m_nagad: 'Nagad', m_card: 'Card', m_other: 'Other',
    print_receipt: 'Print receipt', need_item: 'Add at least one item with a quantity.', bad_number: 'Check the numbers.',
    pay_title: 'Receive payment — {name}', current_due: 'Current due', amount: 'Amount', amount_needed: 'Enter an amount.',
    adj_title: 'Adjust due — {name}', adj_amount: 'Amount (+ adds to due, − reduces due)', reason: 'Reason', reason_needed: 'Please give a reason.',
    void_title: 'Cancel this entry?', void_hint: 'The entry stays in the history marked as cancelled, and the due is corrected.',
    edit_title: 'Edit customer', sms_opt_out: 'Customer does not want SMS',
    sms_title: 'SMS reminder — {name}', sms_parts: '{n} SMS · {len} characters', sms_no_phone: 'This customer has no valid mobile number.', sms_opted_out: 'This customer asked not to receive SMS.',
    sms_send: 'Send SMS', sms_queued: 'SMS queued — it will be sent when this PC syncs.', sms_recent: 'Note: an SMS was already sent to this customer in the last 24 hours.',
    sms_status_queued: 'waiting', sms_status_sent: 'sent', sms_status_failed: 'failed', sms_status_rejected: 'not sent', sms_history: 'SMS sent',
    confirm_remove_face: 'Remove all saved face data and photo for {name}? Their account and history are kept.',
    confirm_delete: 'Delete {name}? Their face data is erased now. Their sales history is kept for your accounts.',
    saved: 'Saved', sale_saved: 'Sale saved', sale_saved_due: 'Sale saved — {due} added to due', payment_saved: 'Payment of {amt} saved', registered: '{name} registered', face_added: 'Face samples saved',
    // reports
    rep_today: 'Today', rep_yesterday: 'Yesterday', rep_7d: 'Last 7 days', rep_month: 'This month', rep_last_month: 'Last month', rep_custom: 'Custom', from: 'From', to: 'To',
    rep_billed: 'Sales', rep_collected: 'Cash collected', rep_credit: 'Given on credit', rep_payments: 'Due payments received', rep_outstanding: 'Total outstanding now',
    rep_visitors: 'Customers recognised', rep_new: 'New customers', rep_sales_n: '{n} sales', rep_daily: 'Day by day', rep_items: 'Top items', rep_staff: 'By staff',
    rep_debtors: 'Customers who owe', rep_sms_all: 'SMS all debtors', rep_export: 'Export CSV', rep_print: 'Print report', rep_tx: 'All transactions', day: 'Day',
    rep_net: 'Change in dues', rep_voided: '{n} cancelled entries not counted', rep_bulk_confirm: 'Send a due reminder SMS to {n} customers?', rep_bulk_done: '{n} SMS queued',
    min_due: 'Minimum due',
    // settings
    set_shop: 'Shop', set_cameras: 'Cameras', set_recognition: 'Recognition', set_staff: 'Staff', set_sms: 'SMS', set_printer: 'Printer', set_backup: 'Backup', set_activity: 'Activity log', set_about: 'About & sync',
    shop_name: 'Shop name', address: 'Address', receipt_footer: 'Receipt footer',
    cam_add_webcam: '+ USB / built-in camera', cam_add_stream: '+ CCTV / IP camera', cam_name: 'Camera name', cam_device: 'Device', cam_url: 'Stream address (RTSP / HTTP)',
    cam_url_hint: 'Example: rtsp://admin:password@192.168.1.64:554/Streaming/Channels/102 — use the camera’s sub-stream for best speed.',
    cam_test: 'Test connection', cam_testing: 'Connecting…', cam_test_ok: 'Connected', cam_enabled: 'Enabled', cam_remove: 'Remove', cam_fps: 'Frames per second',
    rec_threshold: 'Match strictness', rec_strict: 'Stricter', rec_loose: 'Looser', rec_threshold_hint: 'If the wrong person is recognised, move left. If regulars are not recognised, add more face samples first.',
    rec_mode: 'Detection mode', rec_fast: 'Fast', rec_accurate: 'Accurate (better for far CCTV views)', rec_visit_gap: 'New visit after (minutes)', rec_sound: 'Play a sound when a customer arrives',
    idle_lock: 'Lock screen after inactivity (minutes, 0 = never)',
    staff_add: '+ Add staff', staff_name: 'Name', role: 'Role', active: 'Active', new_pin: 'New PIN (leave empty to keep)', staff_title: 'Staff member',
    sms_template_bn: 'Bangla message', sms_template_en: 'English message', sms_default_lang: 'Default language', sms_vars: 'You can use {name}, {due}, {shop}, {phone}.', sms_usage: 'SMS used this month: {used} of {quota}',
    printer: 'Printer', printer_default: 'System default', paper: 'Paper', silent_print: 'Print without asking', auto_print: 'Print a receipt after every sale',
    backup_auto: 'Automatic backups are made every day on this PC and kept for 14 days. Your data is also stored safely on the server whenever this PC is online.',
    backup_export: 'Save a backup file…', backup_restore_file: 'Restore from a file…', backup_restore: 'Restore', backup_restore_confirm: 'Restore {name}? The app will restart. Changes from other PCs will sync back in.',
    about_version: 'Version {v}', about_device: 'This PC', about_shop: 'Shop', about_valid: 'Subscription valid until', sync_now: 'Sync now', open_logs: 'Open log files', pending: 'Waiting to upload',
    lang: 'Language',
    perm_denied: 'Your role cannot change this.',
    err_generic: 'Something went wrong',
    bridges: 'Camera bridges', bridge: 'Camera bridge', bridge_choose: 'Choose a camera bridge', bridge_none: 'No camera bridge yet. A bridge is a small program on any PC in the shop that lets phones and tablets see your CCTV cameras.',
    bridge_pair: '+ Pair a camera bridge', bridge_code_title: 'Pair a camera bridge', bridge_code_help: 'On the shop PC that can reach your CCTV cameras, start the FaceLedger Camera Bridge and type this code. The code works once, for 10 minutes.',
    bridge_online: 'online', bridge_offline: 'offline', bridge_remove_confirm: 'Remove camera bridge {name}?', bridge_host: 'Share this PC’s CCTV cameras with the shop’s phones and tablets (act as a camera bridge)',
    bridge_host_hint: 'Keep this PC switched on with FaceLedger open. Phones and tablets then add CCTV cameras through it.', bridge_needed: 'Pair a camera bridge first (below).',
    lic_title: 'Activate FaceLedger', lic_intro: 'Send this Install ID to {seller} to get your key.', lic_intro_plain: 'Send this Install ID to your FaceLedger seller to get your key.',
    install_id: 'Install ID', copy: 'Copy', copied: 'Copied', enter_key: 'Enter key', key_ph: 'Paste the key here (FL1-…)', apply_key: 'Activate', key_ok: 'Key accepted — valid until {date}',
    not_personalised: 'This copy of FaceLedger has not been set up by the seller. Please get your copy from your FaceLedger seller.',
    seller_contact: 'Seller', renew_key: 'Enter new key', lic_expiring: 'Your key expires in {n} days. Contact {seller} for a new key.', lic_clock: 'This PC’s date is earlier than the last time FaceLedger was used. Please correct the date and time — sales are paused until then.',
    key_valid_until: 'Key valid until', keys_applied: 'Keys entered', key_pill: 'Key: {n} days left', key_pill_trial: 'Trial: {n} days left', key_pill_expired: 'Key expired',
    restore_first: 'Moving from another PC? Restore a backup', backup_reminder: 'Back up your data — last backup: {when}.', backup_now: 'Back up now',
    wa_send: 'WhatsApp', sms_app: 'SMS app', reminder_offline: 'Opens WhatsApp or the SMS app with the message ready (WhatsApp needs internet).', reminders_list: 'Send due reminders',
    cctv_offline_hint: 'To use CCTV offline, connect the DVR/NVR HDMI output to this PC with a USB HDMI capture card. It then appears here as a normal camera.',
    backup_offline: 'Your data is stored only in this browser on this PC. Clearing browser data or a broken PC will erase it — save a backup file regularly (on a USB stick or Google Drive).',
    last_backup: 'Last backup: {when}', licence_moved: 'The key belongs to this PC (Install ID). After moving to a new PC, ask your seller for a key for the new Install ID.', the_seller: 'your FaceLedger seller',
    lic_readonly_off: 'Key expired — new sales are paused. You can still view accounts and receive payments.', lic_grace_off: 'Key expired — enter a new key within {n} days to keep selling.', due_reminder: 'Due reminder', shop_name_setup: 'Shop name (printed on receipts and reminders)',
    auto_backup: 'Automatic backup', auto_backup_hint: 'Choose a folder once (for example a folder in Documents that Google Drive or OneDrive copies). FaceLedger then saves a backup there by itself every day and keeps the last 30.',
    auto_choose: 'Choose backup folder…', auto_change: 'Change folder…', auto_off: 'Turn off', auto_now: 'Back up now', auto_status: 'Saving automatically to the folder “{folder}”. Last backup: {when}.',
    auto_paused: 'Automatic backup is paused until you allow it again (the browser asks after a restart).', auto_resume: 'Allow backup', auto_unsupported: 'This browser cannot save backups automatically. Use Chrome or Edge.',
    auto_failed: 'Automatic backup failed: {err}', auto_setup_banner: 'Turn on automatic backup so your data is safe even if the browser is cleared.', auto_setup: 'Set up automatic backup', auto_done: 'Backup saved to “{folder}”',
    visit_one: '1 visit', opening_due_note: 'Opening due',
    set_privacy: 'Privacy & data', hide_amounts: 'Hide due amounts on screen', hide_amounts_hint: "Shows ••• instead of amounts, so customers waiting at the counter can't read each other's dues. Tap a hidden amount to show it for a moment.",
    hide_amounts_short: 'Hide amounts', show_amounts: 'Show amounts', tap_to_show: 'Tap to show',
    retention_title: 'Delete face data of inactive customers', retention_label: "Erase a customer's face data if they don't visit for", retention_off: 'Never (not recommended)', months_n: '{n} months',
    retention_hint: "Face data is sensitive personal information. Erasing it for customers who stopped coming follows Bangladesh's data-protection rules. The customer's name and account stay; only the photo and face data are removed.",
    purge_now: 'Delete inactive face data now', purged_toast: 'Face data erased for {n} customer(s)', purged_none: 'No inactive face data to delete',
    consent_on: 'Face saved with the customer\'s consent on {date}', privacy_law_note: 'Only register faces with the customer\'s agreement, show a notice that cameras are used, and remove a customer\'s face data on request.',
    help: 'Help', help_title: 'How to use FaceLedger', got_it: 'Got it',
    help_counter_h: 'The counter screen', help_counter_b: 'When a registered customer stands in front of the camera, their photo, name and amount due appear on the right. A red amount means they owe money.',
    help_register_h: 'Adding a new customer', help_register_b: 'When someone new faces the camera, a yellow bar says “New face”. Ask them, then press Register. Ask them to look at the camera and turn their head a little while samples are taken.',
    help_money_h: 'Sales and payments', help_money_b: 'Use New sale to record what a customer buys and how much they paid now — the rest is added to their due. Use Receive payment when they pay off some due.',
    help_reminder_h: 'Due reminders', help_reminder_b: 'Press the reminder button to open WhatsApp or the SMS app with a ready-made message about the customer’s due.',
    help_backup_h: 'Keep your data safe', help_backup_b: 'Your data is on this computer. Set up automatic backup, or save a backup file to a USB or Google Drive from Settings → Backup.',
    help_keys_h: 'Keyboard shortcuts', help_keys_b: 'With a customer on screen: S = new sale, P = receive payment, R = reminder, E = edit, F = add face. Press / to search customers.',
    gs_title: 'Welcome! Let’s set up your shop', gs_sub: 'Three quick steps and you’re ready:',
    gs_shop: 'Add your shop name', gs_shop_s: 'Shown on receipts and reminders', gs_camera: 'Connect a camera', gs_camera_s: 'A USB webcam at the counter works best',
    gs_first: 'Register your first customer', gs_first_s: 'When a new face appears, press Register', gs_open: 'Open', gs_done_lbl: 'Done', gs_hide: 'Hide this',
    waiting_ready_ico: '👋',
    install_app: 'Install app', web_backup: 'Your data is saved on this device and on the server whenever you are online. You can also download a backup file.',
  };

  const bn = {
    app_name: 'ফেসলেজার',
    act_title: 'এই কম্পিউটার চালু করুন', act_intro: 'আপনার ফেসলেজার প্রদানকারীর দেওয়া দোকান কোড ও অ্যাক্টিভেশন কী লিখুন।',
    act_code: 'দোকান কোড', act_key: 'অ্যাক্টিভেশন কী', act_pc: 'এই কম্পিউটারের নাম', act_btn: 'চালু করুন', act_working: 'চালু হচ্ছে…',
    act_server: 'সার্ভার', setup_title: 'মালিকের অ্যাকাউন্ট তৈরি করুন', setup_intro: 'মালিক কর্মী যোগ করতে, সেটিংস বদলাতে ও রিপোর্ট দেখতে পারবেন। মনে রাখার মতো একটি পিন দিন।',
    your_name: 'আপনার নাম', pin: 'পিন (৪–৮ সংখ্যা)', pin_confirm: 'আবার পিন দিন', pin_mismatch: 'পিন মেলেনি', create: 'তৈরি করুন',
    login_title: 'কাউন্টারে কে আছেন?', login_pin: 'পিন দিন', login_btn: 'লগ ইন', locked_title: 'স্ক্রিন লক করা', unlock: 'খুলুন', switch_user: 'অন্য ব্যবহারকারী',
    nav_counter: 'কাউন্টার', nav_customers: 'ক্রেতা', nav_reports: 'রিপোর্ট', nav_settings: 'সেটিংস',
    lock: 'লক', logout: 'লগ আউট', role_owner: 'মালিক', role_manager: 'ম্যানেজার', role_cashier: 'ক্যাশিয়ার',
    sync_ok: 'সিঙ্ক হয়েছে {ago}', sync_syncing: 'সিঙ্ক হচ্ছে…', sync_offline: 'অফলাইন — {n}টি বাকি', sync_error: 'সিঙ্কে সমস্যা', sync_revoked: 'কম্পিউটার সরানো হয়েছে', sync_idle: 'এখনও সিঙ্ক হয়নি',
    lic_grace: 'সাবস্ক্রিপশন: {n} দিনের মধ্যে নবায়ন করুন', lic_readonly: 'সাবস্ক্রিপশন শেষ — বিক্রি বন্ধ আছে', lic_offline_soon: 'ফেসলেজার চালু রাখতে শীঘ্রই ইন্টারনেটে যুক্ত হন',
    lic_suspended: 'অ্যাকাউন্ট স্থগিত — প্রদানকারীর সাথে যোগাযোগ করুন', lic_revoked: 'এই কম্পিউটারটি দোকানের অ্যাকাউন্ট থেকে সরানো হয়েছে', lic_days: '{n} দিন বাকি',
    clock_wrong: 'এই কম্পিউটারের ঘড়ি {n} মিনিট ভুল। তারিখ ও সময় ঠিক করুন।',
    update_ready: 'সংস্করণ {v} প্রস্তুত।', restart_update: 'আপডেট করতে রিস্টার্ট করুন',
    cam_off: 'কোনো ক্যামেরা সেট করা নেই', cam_off_hint: 'ইউএসবি ওয়েবক্যাম বা সিসিটিভি/আইপি ক্যামেরা যোগ করতে সেটিংস → ক্যামেরা-তে যান।',
    cam_connecting: 'সংযোগ হচ্ছে…', cam_error: 'ক্যামেরায় সমস্যা — আবার চেষ্টা হচ্ছে', models_loading: 'মুখ চেনার ব্যবস্থা চালু হচ্ছে…', models_failed: 'মুখ চেনার ব্যবস্থা চালু হয়নি',
    faces_in_view: '{n}টি মুখ দেখা যাচ্ছে', arrivals: 'আজ যারা এসেছেন', arrivals_empty: 'চেনা ক্রেতারা দোকানে ঢুকলে এখানে দেখা যাবে।',
    new_face: 'নতুন মুখ — নিবন্ধিত নয়', register: 'নিবন্ধন', dismiss: 'বাদ দিন',
    waiting: 'ক্রেতার অপেক্ষায়…', waiting_hint: 'নিবন্ধিত ক্রেতাকে চেনা গেলে তার বকেয়া ও কেনাকাটার হিসাব এখানে নিজে থেকেই আসবে।',
    recognised: 'ক্যামেরা চিনেছে', amount_due: 'বকেয়া', advance: 'অগ্রিম জমা', no_dues: 'কোনো বকেয়া নেই',
    visits: '{n} বার এসেছেন', last_seen: 'শেষ দেখা {ago}', never: 'কখনও না', no_face: 'মুখ সংরক্ষিত নেই — ক্যামেরা এখনও এই ক্রেতাকে চিনতে পারবে না।',
    new_sale: 'নতুন বিক্রি', receive_payment: 'টাকা জমা', add_face: 'মুখ যোগ', edit: 'সম্পাদনা', more: 'আরও', sms_reminder: 'এসএমএস রিমাইন্ডার',
    adjust_due: 'বকেয়া সমন্বয়', remove_face: 'মুখের তথ্য মুছুন', delete_customer: 'ক্রেতা মুছুন', print_statement: 'হিসাব প্রিন্ট',
    usually_buys: 'সাধারণত কেনেন', history: 'লেনদেনের ইতিহাস', no_purchases: 'এখনও কোনো কেনাকাটা নেই।', no_tx: 'এখনও কোনো লেনদেন নেই।',
    col_date: 'তারিখ', col_details: 'বিবরণ', col_bill: 'বিল', col_paid: 'জমা', col_change: 'বকেয়া ±', col_staff: 'কর্মী',
    tx_payment: 'বকেয়া জমা', tx_adjust: 'বকেয়া সমন্বয়', tx_void: 'বাতিল', voided: 'বাতিল', cancel_entry: 'বাতিল করুন', print: 'প্রিন্ট', reprint: 'আবার প্রিন্ট',
    search: 'নাম বা মোবাইল দিয়ে খুঁজুন…', with_dues: 'শুধু বকেয়া', add_customer: '+ ক্রেতা যোগ', customers_count: '{n} জন ক্রেতা', owing: '{n} জনের বকেয়া',
    total_outstanding: 'মোট বকেয়া', sort_due: 'বেশি বকেয়া', sort_name: 'নাম', sort_recent: 'সাম্প্রতিক', no_matches: 'কিছু পাওয়া যায়নি।',
    no_customers: 'এখনও কোনো ক্রেতা নেই। ক্যামেরা চালু করুন — নতুন মুখ এলে নিবন্ধনের সুযোগ দেখাবে।', select_customer: 'হিসাব দেখতে একজন ক্রেতা বাছুন।',
    cancel: 'বাতিল', save: 'সংরক্ষণ', close: 'বন্ধ', confirm: 'নিশ্চিত', yes: 'হ্যাঁ', no: 'না', required: 'আবশ্যক',
    reg_title: 'ক্রেতা নিবন্ধন', samples: 'মুখের নমুনা', sample_hint: 'ক্রেতাকে ক্যামেরার দিকে তাকাতে বলুন এবং মাথা একটু একটু ঘোরাতে বলুন। নমুনা নিজে থেকেই নেওয়া হবে।',
    q_too_small: 'ক্যামেরার আরও কাছে আসুন', q_low_confidence: 'মুখ পরিষ্কার নয়', q_turned_away: 'ক্যামেরার দিকে তাকান', q_tilted: 'মাথা সোজা রাখুন', q_cut_off: 'মাঝখানে আসুন', q_no_face: 'কোনো মুখ দেখা যাচ্ছে না',
    attach_to: 'এই মুখ যুক্ত করুন', new_customer: 'নতুন ক্রেতা', name: 'নাম', phone: 'মোবাইল নম্বর', notes: 'নোট', notes_ph: 'যেমন: ৪ নং রোডের বাসা, মাসিক কেনেন',
    opening_due: 'আগের বকেয়া', consent: 'দোকান যেন হিসাব খুঁজে পায় সেজন্য ক্রেতা তার মুখের ছবি সংরক্ষণে সম্মতি দিয়েছেন।',
    consent_needed: 'ক্রেতার সম্মতি নিশ্চিত করুন।', need_samples: 'আগে অন্তত ৩টি ভালো মুখের নমুনা নিন।', name_needed: 'নাম দিতে হবে।',
    add_face_title: 'মুখের নমুনা যোগ — {name}', set_photo: 'প্রোফাইল ছবি হিসেবেও ব্যবহার করুন', face_only_one: 'ক্যামেরার সামনে শুধু {name} থাকবেন।',
    sale_title: 'নতুন বিক্রি — {name}', item: 'পণ্য', qty: 'পরিমাণ', unit_price: 'দর', add_item: '+ পণ্য যোগ', total: 'মোট', paid_now: 'এখন জমা', full: 'পুরো', none: 'কিছু না',
    added_to_due: 'বকেয়ায় যোগ', note: 'নোট', method: 'মাধ্যম', m_cash: 'নগদ', m_bkash: 'বিকাশ', m_nagad: 'নগদ (মোবাইল)', m_card: 'কার্ড', m_other: 'অন্যান্য',
    print_receipt: 'রসিদ প্রিন্ট', need_item: 'অন্তত একটি পণ্য ও পরিমাণ দিন।', bad_number: 'সংখ্যাগুলো ঠিক আছে কিনা দেখুন।',
    pay_title: 'টাকা জমা — {name}', current_due: 'বর্তমান বকেয়া', amount: 'পরিমাণ', amount_needed: 'টাকার পরিমাণ দিন।',
    adj_title: 'বকেয়া সমন্বয় — {name}', adj_amount: 'পরিমাণ (+ বকেয়া বাড়বে, − বকেয়া কমবে)', reason: 'কারণ', reason_needed: 'কারণ লিখুন।',
    void_title: 'এই লেনদেন বাতিল করবেন?', void_hint: 'লেনদেনটি ইতিহাসে "বাতিল" হিসেবে থাকবে এবং বকেয়া ঠিক হয়ে যাবে।',
    edit_title: 'ক্রেতার তথ্য সম্পাদনা', sms_opt_out: 'ক্রেতা এসএমএস চান না',
    sms_title: 'এসএমএস রিমাইন্ডার — {name}', sms_parts: '{n}টি এসএমএস · {len} অক্ষর', sms_no_phone: 'এই ক্রেতার সঠিক মোবাইল নম্বর নেই।', sms_opted_out: 'এই ক্রেতা এসএমএস না পাঠাতে বলেছেন।',
    sms_send: 'এসএমএস পাঠান', sms_queued: 'এসএমএস লাইনে আছে — সিঙ্ক হলে পাঠানো হবে।', sms_recent: 'খেয়াল করুন: গত ২৪ ঘণ্টায় এই ক্রেতাকে একটি এসএমএস পাঠানো হয়েছে।',
    sms_status_queued: 'অপেক্ষমাণ', sms_status_sent: 'পাঠানো হয়েছে', sms_status_failed: 'ব্যর্থ', sms_status_rejected: 'পাঠানো হয়নি', sms_history: 'পাঠানো এসএমএস',
    confirm_remove_face: '{name}-এর সব মুখের তথ্য ও ছবি মুছবেন? হিসাব ও ইতিহাস থাকবে।',
    confirm_delete: '{name}-কে মুছবেন? মুখের তথ্য এখনই মুছে যাবে। আপনার হিসাবের জন্য বিক্রির ইতিহাস থাকবে।',
    saved: 'সংরক্ষিত', sale_saved: 'বিক্রি সংরক্ষিত', sale_saved_due: 'বিক্রি সংরক্ষিত — বকেয়ায় {due} যোগ হয়েছে', payment_saved: '{amt} জমা সংরক্ষিত', registered: '{name} নিবন্ধিত হয়েছেন', face_added: 'মুখের নমুনা সংরক্ষিত',
    rep_today: 'আজ', rep_yesterday: 'গতকাল', rep_7d: 'গত ৭ দিন', rep_month: 'এই মাস', rep_last_month: 'গত মাস', rep_custom: 'নিজে বাছুন', from: 'থেকে', to: 'পর্যন্ত',
    rep_billed: 'বিক্রি', rep_collected: 'নগদ আদায়', rep_credit: 'বাকিতে বিক্রি', rep_payments: 'বকেয়া আদায়', rep_outstanding: 'এখন মোট বকেয়া',
    rep_visitors: 'চেনা ক্রেতা এসেছেন', rep_new: 'নতুন ক্রেতা', rep_sales_n: '{n}টি বিক্রি', rep_daily: 'দিনভিত্তিক', rep_items: 'বেশি বিক্রিত পণ্য', rep_staff: 'কর্মীভিত্তিক',
    rep_debtors: 'যাদের বকেয়া আছে', rep_sms_all: 'সবাইকে এসএমএস', rep_export: 'CSV ডাউনলোড', rep_print: 'রিপোর্ট প্রিন্ট', rep_tx: 'সব লেনদেন', day: 'দিন',
    rep_net: 'বকেয়ার পরিবর্তন', rep_voided: '{n}টি বাতিল লেনদেন গণনা হয়নি', rep_bulk_confirm: '{n} জন ক্রেতাকে বকেয়ার এসএমএস পাঠাবেন?', rep_bulk_done: '{n}টি এসএমএস লাইনে',
    min_due: 'ন্যূনতম বকেয়া',
    set_shop: 'দোকান', set_cameras: 'ক্যামেরা', set_recognition: 'মুখ চেনা', set_staff: 'কর্মী', set_sms: 'এসএমএস', set_printer: 'প্রিন্টার', set_backup: 'ব্যাকআপ', set_activity: 'কার্যক্রম', set_about: 'তথ্য ও সিঙ্ক',
    shop_name: 'দোকানের নাম', address: 'ঠিকানা', receipt_footer: 'রসিদের নিচের লেখা',
    cam_add_webcam: '+ ইউএসবি / বিল্ট-ইন ক্যামেরা', cam_add_stream: '+ সিসিটিভি / আইপি ক্যামেরা', cam_name: 'ক্যামেরার নাম', cam_device: 'ডিভাইস', cam_url: 'স্ট্রিম ঠিকানা (RTSP / HTTP)',
    cam_url_hint: 'উদাহরণ: rtsp://admin:password@192.168.1.64:554/Streaming/Channels/102 — দ্রুত কাজের জন্য ক্যামেরার সাব-স্ট্রিম ব্যবহার করুন।',
    cam_test: 'সংযোগ পরীক্ষা', cam_testing: 'সংযোগ হচ্ছে…', cam_test_ok: 'সংযুক্ত', cam_enabled: 'চালু', cam_remove: 'সরান', cam_fps: 'প্রতি সেকেন্ডে ফ্রেম',
    rec_threshold: 'মেলানোর কড়াকড়ি', rec_strict: 'বেশি কড়া', rec_loose: 'কম কড়া', rec_threshold_hint: 'ভুল মানুষ চিনলে বাঁয়ে সরান। নিয়মিত ক্রেতাকে না চিনলে আগে আরও মুখের নমুনা যোগ করুন।',
    rec_mode: 'শনাক্তকরণ পদ্ধতি', rec_fast: 'দ্রুত', rec_accurate: 'নির্ভুল (দূরের সিসিটিভির জন্য ভালো)', rec_visit_gap: 'নতুন আগমন গণনা (মিনিট পর)', rec_sound: 'ক্রেতা এলে শব্দ বাজবে',
    idle_lock: 'নিষ্ক্রিয় থাকলে স্ক্রিন লক (মিনিট, ০ = কখনও না)',
    staff_add: '+ কর্মী যোগ', staff_name: 'নাম', role: 'পদ', active: 'সক্রিয়', new_pin: 'নতুন পিন (না বদলালে খালি রাখুন)', staff_title: 'কর্মী',
    sms_template_bn: 'বাংলা বার্তা', sms_template_en: 'ইংরেজি বার্তা', sms_default_lang: 'ডিফল্ট ভাষা', sms_vars: '{name}, {due}, {shop}, {phone} ব্যবহার করতে পারেন।', sms_usage: 'এ মাসে এসএমএস ব্যবহার: {quota}টির মধ্যে {used}টি',
    printer: 'প্রিন্টার', printer_default: 'সিস্টেম ডিফল্ট', paper: 'কাগজ', silent_print: 'জিজ্ঞাসা ছাড়াই প্রিন্ট', auto_print: 'প্রতিটি বিক্রির পর রসিদ প্রিন্ট',
    backup_auto: 'এই কম্পিউটারে প্রতিদিন নিজে থেকে ব্যাকআপ হয় এবং ১৪ দিন রাখা হয়। কম্পিউটার অনলাইনে থাকলে আপনার তথ্য সার্ভারেও নিরাপদে থাকে।',
    backup_export: 'ব্যাকআপ ফাইল সংরক্ষণ…', backup_restore_file: 'ফাইল থেকে ফিরিয়ে আনুন…', backup_restore: 'ফিরিয়ে আনুন', backup_restore_confirm: '{name} ফিরিয়ে আনবেন? অ্যাপ রিস্টার্ট হবে। অন্য কম্পিউটারের পরিবর্তন আবার সিঙ্ক হয়ে আসবে।',
    about_version: 'সংস্করণ {v}', about_device: 'এই কম্পিউটার', about_shop: 'দোকান', about_valid: 'সাবস্ক্রিপশন মেয়াদ', sync_now: 'এখনই সিঙ্ক', open_logs: 'লগ ফাইল খুলুন', pending: 'আপলোডের অপেক্ষায়',
    lang: 'ভাষা',
    perm_denied: 'আপনার পদে এটি বদলানো যায় না।',
    err_generic: 'কিছু একটা সমস্যা হয়েছে',
    bridges: 'ক্যামেরা ব্রিজ', bridge: 'ক্যামেরা ব্রিজ', bridge_choose: 'ক্যামেরা ব্রিজ বাছুন', bridge_none: 'এখনও কোনো ক্যামেরা ব্রিজ নেই। ব্রিজ হলো দোকানের যেকোনো কম্পিউটারে চলা একটি ছোট প্রোগ্রাম, যার মাধ্যমে ফোন ও ট্যাবলেট সিসিটিভি ক্যামেরা দেখতে পায়।',
    bridge_pair: '+ ক্যামেরা ব্রিজ যুক্ত করুন', bridge_code_title: 'ক্যামেরা ব্রিজ যুক্ত করুন', bridge_code_help: 'যে কম্পিউটার সিসিটিভি ক্যামেরার সাথে যুক্ত, সেখানে ফেসলেজার ক্যামেরা ব্রিজ চালু করে এই কোডটি লিখুন। কোডটি ১০ মিনিটের জন্য একবারই কাজ করবে।',
    bridge_online: 'অনলাইন', bridge_offline: 'অফলাইন', bridge_remove_confirm: '{name} ক্যামেরা ব্রিজ সরাবেন?', bridge_host: 'এই কম্পিউটারের সিসিটিভি ক্যামেরা দোকানের ফোন ও ট্যাবলেটের সাথে শেয়ার করুন (ক্যামেরা ব্রিজ হিসেবে)',
    bridge_host_hint: 'এই কম্পিউটার চালু ও ফেসলেজার খোলা রাখুন। তখন ফোন ও ট্যাবলেট এর মাধ্যমে সিসিটিভি ক্যামেরা যোগ করতে পারবে।', bridge_needed: 'আগে একটি ক্যামেরা ব্রিজ যুক্ত করুন (নিচে)।',
    lic_title: 'ফেসলেজার চালু করুন', lic_intro: 'কী পেতে এই ইনস্টল আইডি {seller}-কে পাঠান।', lic_intro_plain: 'কী পেতে এই ইনস্টল আইডি আপনার ফেসলেজার বিক্রেতাকে পাঠান।',
    install_id: 'ইনস্টল আইডি', copy: 'কপি', copied: 'কপি হয়েছে', enter_key: 'কী দিন', key_ph: 'এখানে কী পেস্ট করুন (FL1-…)', apply_key: 'চালু করুন', key_ok: 'কী গ্রহণ করা হয়েছে — মেয়াদ {date} পর্যন্ত',
    not_personalised: 'ফেসলেজারের এই কপিটি বিক্রেতা প্রস্তুত করেননি। আপনার ফেসলেজার বিক্রেতার কাছ থেকে কপি নিন।',
    seller_contact: 'বিক্রেতা', renew_key: 'নতুন কী দিন', lic_expiring: 'আপনার কী-এর মেয়াদ {n} দিনে শেষ হবে। নতুন কী-এর জন্য {seller}-এর সাথে যোগাযোগ করুন।', lic_clock: 'এই কম্পিউটারের তারিখ আগের ব্যবহারের চেয়েও পেছনে। তারিখ ও সময় ঠিক করুন — ততক্ষণ বিক্রি বন্ধ থাকবে।',
    key_valid_until: 'কী-এর মেয়াদ', keys_applied: 'দেওয়া কী', key_pill: 'কী: {n} দিন বাকি', key_pill_trial: 'ট্রায়াল: {n} দিন বাকি', key_pill_expired: 'কী-এর মেয়াদ শেষ',
    restore_first: 'অন্য কম্পিউটার থেকে আসছেন? ব্যাকআপ ফিরিয়ে আনুন', backup_reminder: 'তথ্যের ব্যাকআপ রাখুন — শেষ ব্যাকআপ: {when}।', backup_now: 'এখনই ব্যাকআপ',
    wa_send: 'হোয়াটসঅ্যাপ', sms_app: 'এসএমএস অ্যাপ', reminder_offline: 'হোয়াটসঅ্যাপ বা এসএমএস অ্যাপে বার্তা লেখা অবস্থায় খুলবে (হোয়াটসঅ্যাপে ইন্টারনেট লাগবে)।', reminders_list: 'বকেয়ার রিমাইন্ডার পাঠান',
    cctv_offline_hint: 'অফলাইনে সিসিটিভি ব্যবহার করতে ডিভিআর/এনভিআর-এর HDMI আউটপুট একটি ইউএসবি HDMI ক্যাপচার কার্ড দিয়ে এই কম্পিউটারে লাগান। তখন এটি সাধারণ ক্যামেরা হিসেবে এখানে দেখাবে।',
    backup_offline: 'আপনার তথ্য শুধু এই কম্পিউটারের ব্রাউজারে আছে। ব্রাউজারের তথ্য মুছলে বা কম্পিউটার নষ্ট হলে সব মুছে যাবে — নিয়মিত ব্যাকআপ ফাইল রাখুন (পেনড্রাইভ বা গুগল ড্রাইভে)।',
    last_backup: 'শেষ ব্যাকআপ: {when}', licence_moved: 'কী এই কম্পিউটারের (ইনস্টল আইডির) জন্য। নতুন কম্পিউটারে গেলে নতুন ইনস্টল আইডির জন্য বিক্রেতার কাছে কী চান।', the_seller: 'আপনার ফেসলেজার বিক্রেতা',
    lic_readonly_off: 'কী-এর মেয়াদ শেষ — নতুন বিক্রি বন্ধ। হিসাব দেখা ও টাকা জমা নেওয়া যাবে।', lic_grace_off: 'কী-এর মেয়াদ শেষ — বিক্রি চালু রাখতে {n} দিনের মধ্যে নতুন কী দিন।', due_reminder: 'বকেয়ার রিমাইন্ডার', shop_name_setup: 'দোকানের নাম (রসিদ ও রিমাইন্ডারে থাকবে)',
    auto_backup: 'স্বয়ংক্রিয় ব্যাকআপ', auto_backup_hint: 'একবার একটি ফোল্ডার বাছুন (যেমন Documents-এর এমন ফোল্ডার যা গুগল ড্রাইভ বা ওয়ানড্রাইভে কপি হয়)। তারপর ফেসলেজার প্রতিদিন নিজে থেকে সেখানে ব্যাকআপ রাখবে এবং শেষ ৩০টি রেখে দেবে।',
    auto_choose: 'ব্যাকআপ ফোল্ডার বাছুন…', auto_change: 'ফোল্ডার বদলান…', auto_off: 'বন্ধ করুন', auto_now: 'এখনই ব্যাকআপ', auto_status: '“{folder}” ফোল্ডারে নিজে থেকে ব্যাকআপ হচ্ছে। শেষ ব্যাকআপ: {when}।',
    auto_paused: 'আবার অনুমতি না দেওয়া পর্যন্ত স্বয়ংক্রিয় ব্যাকআপ বন্ধ আছে (ব্রাউজার বন্ধ করে খুললে অনুমতি চায়)।', auto_resume: 'ব্যাকআপের অনুমতি দিন', auto_unsupported: 'এই ব্রাউজার নিজে থেকে ব্যাকআপ রাখতে পারে না। Chrome বা Edge ব্যবহার করুন।',
    auto_failed: 'স্বয়ংক্রিয় ব্যাকআপ হয়নি: {err}', auto_setup_banner: 'ব্রাউজারের তথ্য মুছে গেলেও যেন হিসাব নিরাপদ থাকে, স্বয়ংক্রিয় ব্যাকআপ চালু করুন।', auto_setup: 'স্বয়ংক্রিয় ব্যাকআপ চালু করুন', auto_done: '“{folder}” ফোল্ডারে ব্যাকআপ রাখা হয়েছে',
    visit_one: '১ বার এসেছেন', opening_due_note: 'আগের বকেয়া',
    set_privacy: 'গোপনীয়তা ও তথ্য', hide_amounts: 'স্ক্রিনে বকেয়ার অঙ্ক লুকান', hide_amounts_hint: 'অঙ্কের বদলে ••• দেখায়, যাতে কাউন্টারে অপেক্ষারত ক্রেতারা একে অপরের বকেয়া দেখতে না পারে। লুকানো অঙ্কে চাপ দিলে কিছুক্ষণের জন্য দেখা যাবে।',
    hide_amounts_short: 'অঙ্ক লুকান', show_amounts: 'অঙ্ক দেখান', tap_to_show: 'দেখতে চাপুন',
    retention_title: 'নিষ্ক্রিয় ক্রেতাদের মুখের তথ্য মুছুন', retention_label: 'এত সময় না এলে ক্রেতার মুখের তথ্য মুছে ফেলুন', retention_off: 'কখনও না (পরামর্শ নয়)', months_n: '{n} মাস',
    retention_hint: 'মুখের তথ্য স্পর্শকাতর ব্যক্তিগত তথ্য। যে ক্রেতারা আর আসেন না তাদেরটি মুছে ফেলা বাংলাদেশের তথ্য সুরক্ষা নিয়ম অনুসরণ করে। ক্রেতার নাম ও হিসাব থাকবে; শুধু ছবি ও মুখের তথ্য মুছে যাবে।',
    purge_now: 'নিষ্ক্রিয় মুখের তথ্য এখনই মুছুন', purged_toast: '{n} জন ক্রেতার মুখের তথ্য মুছে ফেলা হয়েছে', purged_none: 'মোছার মতো নিষ্ক্রিয় মুখের তথ্য নেই',
    consent_on: 'ক্রেতার সম্মতিতে মুখ সংরক্ষিত হয়েছে {date}', privacy_law_note: 'শুধু ক্রেতার সম্মতিতে মুখ নিবন্ধন করুন, ক্যামেরা ব্যবহারের নোটিশ রাখুন, এবং অনুরোধে ক্রেতার মুখের তথ্য মুছে দিন।',
    help: 'সাহায্য', help_title: 'ফেসলেজার কীভাবে ব্যবহার করবেন', got_it: 'বুঝেছি',
    help_counter_h: 'কাউন্টার স্ক্রিন', help_counter_b: 'নিবন্ধিত ক্রেতা ক্যামেরার সামনে দাঁড়ালে ডান পাশে তার ছবি, নাম ও বকেয়া দেখাবে। লাল অঙ্ক মানে টাকা বাকি আছে।',
    help_register_h: 'নতুন ক্রেতা যোগ করা', help_register_b: 'নতুন কেউ ক্যামেরার সামনে এলে হলুদ “নতুন মুখ” বার দেখাবে। সম্মতি নিয়ে নিবন্ধন চাপুন। ক্রেতাকে ক্যামেরার দিকে তাকিয়ে মাথা একটু ঘোরাতে বলুন।',
    help_money_h: 'বিক্রি ও জমা', help_money_b: 'নতুন বিক্রি দিয়ে ক্রেতা কী কিনলেন ও এখন কত দিলেন লিখুন — বাকিটা বকেয়ায় যোগ হবে। বকেয়া পরিশোধে টাকা জমা ব্যবহার করুন।',
    help_reminder_h: 'বকেয়ার রিমাইন্ডার', help_reminder_b: 'রিমাইন্ডার বোতামে চাপলে হোয়াটসঅ্যাপ বা এসএমএস অ্যাপ বকেয়ার বার্তা নিয়ে খুলবে।',
    help_backup_h: 'তথ্য নিরাপদ রাখুন', help_backup_b: 'আপনার তথ্য এই কম্পিউটারে আছে। স্বয়ংক্রিয় ব্যাকআপ চালু করুন, অথবা সেটিংস → ব্যাকআপ থেকে পেনড্রাইভ বা গুগল ড্রাইভে ব্যাকআপ ফাইল রাখুন।',
    help_keys_h: 'কীবোর্ড শর্টকাট', help_keys_b: 'ক্রেতা স্ক্রিনে থাকলে: S = নতুন বিক্রি, P = টাকা জমা, R = রিমাইন্ডার, E = সম্পাদনা, F = মুখ যোগ। ক্রেতা খুঁজতে / চাপুন।',
    gs_title: 'স্বাগতম! চলুন দোকান সেট করি', gs_sub: 'তিনটি সহজ ধাপেই প্রস্তুত:',
    gs_shop: 'দোকানের নাম দিন', gs_shop_s: 'রসিদ ও রিমাইন্ডারে দেখাবে', gs_camera: 'ক্যামেরা যুক্ত করুন', gs_camera_s: 'কাউন্টারে ইউএসবি ওয়েবক্যাম সবচেয়ে ভালো',
    gs_first: 'প্রথম ক্রেতা নিবন্ধন করুন', gs_first_s: 'নতুন মুখ এলে নিবন্ধন চাপুন', gs_open: 'খুলুন', gs_done_lbl: 'হয়েছে', gs_hide: 'লুকান',
    waiting_ready_ico: '👋',
    install_app: 'অ্যাপ ইনস্টল', web_backup: 'আপনার তথ্য এই ডিভাইসে এবং অনলাইনে থাকলে সার্ভারে সংরক্ষিত থাকে। চাইলে ব্যাকআপ ফাইলও ডাউনলোড করতে পারেন।',
  };

  const dict = { en, bn };
  let lang = 'bn';
  const missing = new Set();
  function t(key, vars) {
    let s = (dict[lang] && dict[lang][key]) || en[key];
    if (s === undefined) { if (!missing.has(key)) { missing.add(key); console.warn('[i18n] missing', key); } s = key; }
    if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? (lang === 'bn' && typeof vars[k] === 'number' ? FLMoney.asciiToBnDigits(String(vars[k])) : vars[k]) : m));
    return s;
  }
  function setLang(l) { lang = dict[l] ? l : 'en'; document.documentElement.lang = lang; }
  const getLang = () => lang;
  const locale = () => (lang === 'bn' ? 'bn-BD' : 'en-GB');
  function ago(ts) {
    if (!ts) return t('never');
    const m = Math.round((Date.now() - ts) / 60000);
    const rtf = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' });
    if (m < 1) return rtf.format(0, 'minute');
    if (m < 60) return rtf.format(-m, 'minute');
    const h = Math.round(m / 60); if (h < 24) return rtf.format(-h, 'hour');
    return rtf.format(-Math.round(h / 24), 'day');
  }
  // Bangla clock time the way people say it: "সকাল ৯:২৬", "রাত ৮:০৫" (instead of AM/PM)
  function bnTime(ts) {
    const d = new Date(ts), h = d.getHours(), m = d.getMinutes();
    const word = h < 4 ? 'রাত' : h < 6 ? 'ভোর' : h < 12 ? 'সকাল' : h < 15 ? 'দুপুর' : h < 18 ? 'বিকাল' : h < 20 ? 'সন্ধ্যা' : 'রাত';
    return word + ' ' + FLMoney.asciiToBnDigits((h % 12 || 12) + ':' + String(m).padStart(2, '0'));
  }
  function fmtDate(ts, o) {
    const withTime = !o || o.hour !== undefined;
    if (lang === 'bn' && withTime) {
      const { hour, minute, ...dateOnly } = o || { day: 'numeric', month: 'short', year: 'numeric' };
      return new Intl.DateTimeFormat('bn-BD', dateOnly).format(ts) + ', ' + bnTime(ts);
    }
    return new Intl.DateTimeFormat(locale(), o || { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(ts);
  }
  const fmtTime = (ts) => (lang === 'bn' ? bnTime(ts) : new Intl.DateTimeFormat(locale(), { hour: 'numeric', minute: '2-digit' }).format(ts));
  const fmtNum = (n) => new Intl.NumberFormat(locale(), { maximumFractionDigits: 3 }).format(n);
  root.I18N = { t, setLang, getLang, ago, fmtDate, fmtTime, fmtNum, locale, missing, dict };
})(window);
