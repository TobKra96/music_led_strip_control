import Toast from './classes/Toast.js';
import Tagin from '../plugins/tagin/js/tagin.js';

/** @type {Tagin} */
let tagin;

// Init and load all settings.
$(() => {
    // Allow to scroll sidebar when page is reloaded and mouse is already on top of sidebar.
    $('.navbar-content').trigger('mouseover');

    $('#settings_list').slideDown();

    const taginOptions = {
        separator: ',',
        duplicate: false,
        enter: true,
        transform: input => input,
        placeholder: 'Add a group...',
        maximum: 100
    };
    tagin = new Tagin(document.querySelector('.tagin'), taginOptions);

    // Preload dropdown values.
    const promises = [

        $.ajax('/api/resources/logging-levels').done((data) => {
            $.each(data, (key, value) => {
                $('.logging_levels').append(`<option value='${key}'>${value}</option>`);
            });
        }),

        $.ajax('/api/resources/audio-devices').done((data) => {
            $.each(data, (key, value) => {
                $('.audio_devices').append(`<option value='${key}'>${value}</option>`);
            });
        })

    ]

    /**
     * Populate general settings with config values.
     * @param {object} settings
     */
    const populateGeneralSettings = (settings) => {
        tagin.clearTags();
        $.each(settings, (key, value) => {
            const el = $(`#${key}`);
            if (!el.length) {
                return;
            }
            if (el.is(':checkbox')) {
                el.prop('checked', value);
            } else if (el.is('select')) {
                el.val(value);
            } else if (el.hasClass('tagin')) {
                tagin.addTag(value);
            } else {
                el.val(value);
            }
            el.trigger('change');
        });
    }

    /**
     * Populate PIN settings with `security.ini` values.
     * @param {PinSettings} settings
     */
    const populatePinSettings = (settings) => {
        $('#DASHBOARD_PIN').val(settings.DEFAULT_PIN);
        $('#PIN_LOCK_ENABLED').prop('checked', settings.USE_PIN_LOCK);
    }

    /**
     * Call API to get all general settings.
     */
    const getLocalSettings = () => {
        const settingsPromises = [

            $.ajax('/api/settings/general').done((data) => {
                populateGeneralSettings(data.setting_value);
            }),

            $.ajax('/api/auth/pin').done((data) => {
                populatePinSettings(data);
            })

        ]

        Promise.all(settingsPromises).catch((data) => {
            console.log(`Error while getting general settings. Error:\n\n${data.responseText}`);
            new Toast('Error while getting general settings.').error();
        });
    }

    /**
     * Check if PIN is valid before serializing general settings.
     * @return {boolean}
     */
    const _isPinValid = () => {
        const isPinActive = $('#PIN_LOCK_ENABLED').prop('checked');
        const pinLen = $('#DASHBOARD_PIN').val().length;
        return (isPinActive && pinLen >= 4) || (!isPinActive && (pinLen === 0 || pinLen >= 4));
    }

    /**
     * Call API to set general settings.
     * @param {object} settings
     */
    const setGeneralSettings = (settings) => {
        const generalSettings = { settings };

        $.ajax({
            url: '/api/settings/general',
            type: 'POST',
            data: JSON.stringify(generalSettings),
            contentType: 'application/json;charset=UTF-8'
        }).done((data) => {
            console.log(`General settings set successfully. Response:\n\n${JSON.stringify(data, null, '\t')}`);
            new Toast('General settings saved.').success();

            $.ajax({
                url: '/api/system/groups',
                type: 'PATCH',
                contentType: 'application/json;charset=UTF-8'
            }).done((data) => {
                console.log(`Removing any stray device groups:\n\n${JSON.stringify(data, null, '\t')}`);
                loadScheduleTargets();
                loadSchedules();
            });

        }).fail((data) => {
            console.log(`Error while setting general settings. Error:\n\n${data.responseText}`);
            new Toast('Error while saving general settings.').error();
        });
    }

    /**
     * Call API to set validated PIN settings.
     * @param {object} settings
     */
    const setPinSettings = (settings) => {
        const pinData = {
            DEFAULT_PIN: settings.DASHBOARD_PIN,
            USE_PIN_LOCK: settings.PIN_LOCK_ENABLED
        };

        $.ajax({
            url: '/api/auth/pin',
            type: 'POST',
            data: JSON.stringify(pinData),
            contentType: 'application/json;charset=UTF-8'
        });
    }

    /**
     * Serialize general settings as JSON.
     */
    const setLocalSettings = () => {

        if (!_isPinValid()) {
            new Toast('PIN should be more than 4 digits long.').error();
            return;
        }

        const serializedForm = $('#settingsForm .setting_input').serializeJSON({
            checkboxUncheckedValue: 'false',
            customTypes: {
                port: (value) => {
                    return !value || value === '0' || isNaN(value) ? 8080 : parseInt(value);
                },
                tags: () => { return tagin.getTagObjects(); }
            }
        });

        const serializedPinForm = $('#settingsForm .pin_setting').serializeJSON({
            checkboxUncheckedValue: 'false',
            customTypes: {
                pin: (value) => {
                    return value.length < 4 || isNaN(value) ? '' : value;
                }
            }
        });

        setGeneralSettings(serializedForm);
        setPinSettings(serializedPinForm);
    }

    /**
     * Call API to reset PIN settings to default values.
     */
    const resetPinSettings = () => {
        $.ajax({
            url: '/api/auth/pin',
            type: 'DELETE',
            contentType: 'application/json;charset=UTF-8'
        });
    }

    /**
     * Call API to reset general settings to default values.
     */
    const resetSettings = () => {
        $.ajax({
            url: '/api/settings/general',
            type: 'DELETE',
            contentType: 'application/json;charset=UTF-8'
        }).done(() => {
            getLocalSettings();
            loadScheduleTargets();
            loadSchedules();
            resetScheduleForm();
            console.log('Settings reset successfully.');
            new Toast('General settings reset to default.').success();
        }).fail((data) => {
            console.log(`Error while resetting settings. Error:\n\n${data.responseText}`);
            new Toast('Error while resetting settings.').error();
        });
    }

    /**
     * Call API to import new config file.
     */
    const importSettings = () => {
        const fileData = $('#configUpload').prop('files')[0];

        if (!fileData) {
            new Toast('No config file selected.').error();
            return;
        }

        const formData = new FormData();
        formData.append('imported_config', fileData);

        $.ajax({
            url: '/api/settings/configuration/file',
            dataType: 'text',
            cache: false,
            contentType: false,
            processData: false,
            data: formData,
            type: 'POST'
        }).done(() => {
            getLocalSettings();
            loadScheduleTargets();
            loadSchedules();
            resetScheduleForm();
            console.log('General settings imported.');
            new Toast('General settings imported.').success();
        }).fail((data) => {
            console.log(`Error while importing general settings. Error:\n\n${data.responseText}`);
            new Toast('Error while importing general settings.').error();
        });
    }

    /**
     * Fill the effect dropdown from the effects resource.
     * @param {{non_music: Object.<string, string>, music: Object.<string, string>, special: Object.<string, string>}} effects
     */
    const populateGroupEffects = (effects) => {
        const effectSelect = $('#group_control_effect');
        const groups = [
            ['Non-Music Effects', effects.non_music],
            ['Music Effects', effects.music],
            ['Special Effects', effects.special],
        ];

        effectSelect.empty();
        groups.forEach(([label, options]) => {
            const optgroup = $(`<optgroup label="${label}"></optgroup>`);
            $.each(options, (effectId, effectName) => {
                optgroup.append(`<option value="${effectId}">${effectName}</option>`);
            });
            effectSelect.append(optgroup);
        });
    }

    /**
     * Fill the group dropdown, keeping All Devices first.
     * @param {Object.<string, string>} groups
     */
    const populateGroups = (groups) => {
        const groupSelect = $('#group_control_group');
        const selected = groupSelect.val();

        groupSelect.find('option:not([value="all_devices"])').remove();
        $.each(groups, (groupId, groupName) => {
            groupSelect.append(`<option value="${groupId}">${groupName}</option>`);
        });
        groupSelect.val(groupSelect.find(`option[value="${selected}"]`).length ? selected : 'all_devices');
    }

    /**
     * Load the current effect and brightness for the selected group.
     */
    const loadGroupControls = () => {
        const group = $('#group_control_group').val();

        $.ajax({
            url: '/api/settings/general/group',
            data: { group }
        }).done((data) => {
            $('#group_control_effect').val(data.effect);
            $('#group_control_brightness').val(data.brightness);
            $('#group_brightness_value').text(data.brightness);
            $('#apply_group_btn').prop('disabled', false);
        }).fail((data) => {
            $('#apply_group_btn').prop('disabled', true);
            console.log(`Error while loading group lights. Error:\n\n${data.responseText}`);
            new Toast('This group has no devices.').error();
        });
    }

    /**
     * Apply the selected effect and brightness to every device in the group.
     */
    const applyGroupControls = () => {
        const data = {
            group: $('#group_control_group').val(),
            effect: $('#group_control_effect').val(),
            brightness: Number($('#group_control_brightness').val())
        };

        $.ajax({
            url: '/api/settings/general/group',
            type: 'POST',
            data: JSON.stringify(data),
            contentType: 'application/json;charset=UTF-8'
        }).done(() => {
            new Toast('Group lights updated.').success();
        }).fail((data) => {
            console.log(`Error while updating group lights. Error:\n\n${data.responseText}`);
            new Toast('Error while updating group lights.').error();
        });
    }

    const scheduleDays = [
        ['mon', 'Mon'],
        ['tue', 'Tue'],
        ['wed', 'Wed'],
        ['thu', 'Thu'],
        ['fri', 'Fri'],
        ['sat', 'Sat'],
        ['sun', 'Sun'],
    ];
    /** @type {Object.<string, string>} */
    let scheduleTargetNames = { all_devices: 'All Devices' };
    /** @type {Object.<string, string>} */
    let scheduleEffectNames = {};
    /** @type {Object.<string, object>} */
    let currentSchedules = {};

    /**
     * Fill an effect dropdown, optionally omitting Off.
     * @param {JQuery} effectSelect
     * @param {{non_music: Object.<string, string>, music: Object.<string, string>, special: Object.<string, string>}} effects
     * @param {boolean} includeOff
     */
    const populateEffectSelect = (effectSelect, effects, includeOff) => {
        const groups = [
            ['Non-Music Effects', effects.non_music],
            ['Music Effects', effects.music],
        ];
        if (includeOff) {
            groups.push(['Special Effects', effects.special]);
        }

        effectSelect.empty();
        groups.forEach(([label, options]) => {
            const optgroup = $(`<optgroup label="${label}"></optgroup>`);
            $.each(options, (effectId, effectName) => {
                optgroup.append(`<option value="${effectId}">${effectName}</option>`);
                scheduleEffectNames[effectId] = effectName;
            });
            effectSelect.append(optgroup);
        });
    }

    /**
     * Fill the schedule target dropdown with all devices, groups, and devices.
     * @param {Object.<string, string>} groups
     * @param {{id: string, name: string}[]} devices
     */
    const populateScheduleTargets = (groups, devices) => {
        const targetSelect = $('#schedule_target');
        const selected = targetSelect.val() || 'all_devices';

        scheduleTargetNames = { all_devices: 'All Devices' };
        targetSelect.empty().append('<option value="all_devices">All Devices</option>');

        const groupEntries = Object.entries(groups);
        if (groupEntries.length) {
            const groupOptions = $('<optgroup label="Groups"></optgroup>');
            groupEntries.forEach(([groupId, groupName]) => {
                scheduleTargetNames[groupId] = groupName;
                groupOptions.append(`<option value="${groupId}">${groupName}</option>`);
            });
            targetSelect.append(groupOptions);
        }

        if (devices.length) {
            const deviceOptions = $('<optgroup label="Devices"></optgroup>');
            devices.forEach((device) => {
                scheduleTargetNames[device.id] = device.name;
                deviceOptions.append(`<option value="${device.id}">${device.name}</option>`);
            });
            targetSelect.append(deviceOptions);
        }

        targetSelect.val(targetSelect.find(`option[value="${selected}"]`).length ? selected : 'all_devices');
    }

    /**
     * Format selected schedule days for the list.
     * @param {string[]} days
     * @return {string}
     */
    const formatScheduleDays = (days) => {
        if (days.length === 7) {
            return 'Every day';
        }
        return scheduleDays.filter(([day]) => days.includes(day)).map(([, label]) => label).join(', ');
    }

    /**
     * Normalize a time input value to HH:MM.
     * @param {string} value
     * @return {string}
     */
    const normalizeTime = (value) => (value || '').slice(0, 5);

    /**
     * Reset the schedule form to create mode.
     */
    const resetScheduleForm = () => {
        $('#schedule_id').val('');
        $('#schedule_name').val('');
        $('#schedule_target').val('all_devices');
        $('#schedule_on_time').val('18:00');
        $('#schedule_off_time').val('23:00');
        if ($('#schedule_on_effect option').length) {
            $('#schedule_on_effect').prop('selectedIndex', 0);
        }
        $('.schedule_day').prop('checked', true);
        $('#schedule_enabled').prop('checked', true);
        $('#schedule_form_title').text('Add Schedule');
        $('#save_schedule_btn').text('Add Schedule');
        $('#cancel_schedule_btn').addClass('d-none');
    }

    /**
     * Fill the schedule form from an existing schedule.
     * @param {string} scheduleId
     */
    const editSchedule = (scheduleId) => {
        const schedule = currentSchedules[scheduleId];
        if (!schedule) {
            return;
        }

        $('#schedule_id').val(scheduleId);
        $('#schedule_name').val(schedule.name);
        $('#schedule_target').val(schedule.target);
        $('#schedule_on_time').val(schedule.on_time);
        $('#schedule_off_time').val(schedule.off_time);
        $('#schedule_on_effect').val(schedule.on_effect);
        $('.schedule_day').each((_, element) => {
            $(element).prop('checked', schedule.days.includes(element.value));
        });
        $('#schedule_enabled').prop('checked', schedule.enabled);
        $('#schedule_form_title').text('Edit Schedule');
        $('#save_schedule_btn').text('Save Schedule');
        $('#cancel_schedule_btn').removeClass('d-none');
        $('#schedule_name').trigger('focus');
    }

    /**
     * Render the saved schedule list.
     * @param {Object.<string, object>} schedules
     */
    const renderSchedules = (schedules) => {
        currentSchedules = schedules;
        const list = $('#schedule_list');
        list.empty();

        const scheduleIds = Object.keys(schedules);
        if (!scheduleIds.length) {
            list.append('<p id="schedule_empty" class="mb-0 text-muted">No schedules yet.</p>');
            return;
        }

        scheduleIds.forEach((scheduleId) => {
            const schedule = schedules[scheduleId];
            const targetName = scheduleTargetNames[schedule.target] || schedule.target;
            const effectName = scheduleEffectNames[schedule.on_effect] || schedule.on_effect;
            const overnight = schedule.off_time < schedule.on_time ? ' · overnight' : '';
            const item = $(`
                <div class="schedule_item ${schedule.enabled ? '' : 'schedule_item_disabled'}" data-schedule-id="${scheduleId}">
                    <div class="d-flex flex-md-row flex-column justify-content-between align-items-md-center">
                        <div>
                            <strong>${$('<div>').text(schedule.name).html()}</strong>
                            <span class="badge ${schedule.enabled ? 'badge_green' : 'badge-secondary'} ml-2">${schedule.enabled ? 'On' : 'Off'}</span>
                            <div class="text-muted mt-1">${$('<div>').text(targetName).html()} · ${schedule.on_time}–${schedule.off_time}${overnight} · ${formatScheduleDays(schedule.days)} · ${effectName}</div>
                        </div>
                        <div class="mt-2 mt-md-0">
                            <button type="button" class="btn btn-sm btn-primary schedule_edit_btn m-0">Edit</button>
                            <button type="button" class="btn btn-sm btn-danger schedule_delete_btn m-0 ml-2">Delete</button>
                        </div>
                    </div>
                </div>
            `);
            list.append(item);
        });
    }

    /**
     * Collect the schedule form values.
     * @return {object|null}
     */
    const readScheduleForm = () => {
        const name = $('#schedule_name').val().trim();
        const days = $('.schedule_day:checked').map((_, element) => element.value).get();
        const onTime = normalizeTime($('#schedule_on_time').val());
        const offTime = normalizeTime($('#schedule_off_time').val());

        if (!name) {
            new Toast('Enter a schedule name.').error();
            return null;
        }
        if (!onTime || !offTime) {
            new Toast('Choose on and off times.').error();
            return null;
        }
        if (onTime === offTime) {
            new Toast('On and off times must be different.').error();
            return null;
        }
        if (!days.length) {
            new Toast('Select at least one day.').error();
            return null;
        }

        return {
            name,
            enabled: $('#schedule_enabled').prop('checked'),
            target: $('#schedule_target').val(),
            on_time: onTime,
            off_time: offTime,
            days,
            on_effect: $('#schedule_on_effect').val(),
        };
    }

    /**
     * Load devices and groups into the schedule target dropdown.
     */
    const loadScheduleTargets = () => {
        Promise.all([
            $.ajax('/api/system/groups'),
            $.ajax('/api/system/devices')
        ]).then(([groups, devices]) => {
            populateScheduleTargets(groups.groups, devices);
            renderSchedules(currentSchedules);
        }).catch((data) => {
            console.log(`Error while loading schedule targets. Error:\n\n${data.responseText || data}`);
            new Toast('Error while loading schedule targets.').error();
        });
    }

    /**
     * Load saved schedules from the API.
     */
    const loadSchedules = () => {
        $.ajax('/api/settings/general/schedules').done((data) => {
            renderSchedules(data.schedules || {});
        }).fail((data) => {
            console.log(`Error while loading schedules. Error:\n\n${data.responseText}`);
            new Toast('Error while loading schedules.').error();
        });
    }

    /**
     * Create or update a schedule from the form.
     */
    const saveSchedule = () => {
        const schedule = readScheduleForm();
        if (!schedule) {
            return;
        }

        const scheduleId = $('#schedule_id').val();
        const isUpdate = Boolean(scheduleId);
        const payload = isUpdate ? { schedule: scheduleId, ...schedule } : schedule;

        $.ajax({
            url: '/api/settings/general/schedules',
            type: isUpdate ? 'PUT' : 'POST',
            data: JSON.stringify(payload),
            contentType: 'application/json;charset=UTF-8'
        }).done(() => {
            new Toast(isUpdate ? 'Schedule updated.' : 'Schedule saved.').success();
            resetScheduleForm();
            loadSchedules();
        }).fail((data) => {
            console.log(`Error while saving schedule. Error:\n\n${data.responseText}`);
            new Toast('Error while saving schedule.').error();
        });
    }

    /**
     * Delete a saved schedule.
     * @param {string} scheduleId
     */
    const deleteSchedule = (scheduleId) => {
        $.ajax({
            url: '/api/settings/general/schedules',
            type: 'DELETE',
            data: JSON.stringify({ schedule: scheduleId }),
            contentType: 'application/json;charset=UTF-8'
        }).done(() => {
            new Toast('Schedule deleted.').success();
            if ($('#schedule_id').val() === scheduleId) {
                resetScheduleForm();
            }
            loadSchedules();
        }).fail((data) => {
            console.log(`Error while deleting schedule. Error:\n\n${data.responseText}`);
            new Toast('Error while deleting schedule.').error();
        });
    }

    Promise.all(promises).then(() => {
        getLocalSettings();
    }).catch((data) => {
        console.log(data);
        new Toast('Error while preloading dropdown values.').error();
    });

    Promise.all([
        $.ajax('/api/resources/effects'),
        $.ajax('/api/system/groups'),
        $.ajax('/api/system/devices')
    ]).then(([effects, groups, devices]) => {
        populateGroupEffects(effects);
        populateEffectSelect($('#schedule_on_effect'), effects, false);
        populateGroups(groups.groups);
        populateScheduleTargets(groups.groups, devices);
        loadGroupControls();
        loadSchedules();
    }).catch((data) => {
        console.log(data);
        $('#apply_group_btn').prop('disabled', true);
        new Toast('Error while loading group lights.').error();
    });

    $('#group_control_group').on('change', () => {
        loadGroupControls();
    });

    $('#group_control_brightness').on('input', (e) => {
        $('#group_brightness_value').text(e.currentTarget.value);
    });

    $('#apply_group_btn').on('click', () => {
        applyGroupControls();
    });

    $('#save_schedule_btn').on('click', () => {
        saveSchedule();
    });

    $('#cancel_schedule_btn').on('click', () => {
        resetScheduleForm();
    });

    $('#schedule_list').on('click', '.schedule_edit_btn', (e) => {
        editSchedule($(e.currentTarget).closest('.schedule_item').attr('data-schedule-id'));
    });

    $('#schedule_list').on('click', '.schedule_delete_btn', (e) => {
        deleteSchedule($(e.currentTarget).closest('.schedule_item').attr('data-schedule-id'));
    });

    $('#save_btn').on('click', () => {
        setLocalSettings();
    });

    $('#reset_btn').on('click', () => {
        $('#modal_reset_general').modal('show');
    });

    $('#reset_btn_modal').on('click', () => {
        $('#modal_reset_general').modal('hide');
        resetPinSettings();
        resetSettings();
    });

    $('#export_btn').on('click', () => {
        new Toast('Configuration file exported.').success();
    });

    $('#import_btn').on('click', () => {
        importSettings();
    });

    // Insert filename of imported config.
    $('.custom-file-input').on('change', e => {
        const fileName = $('#configUpload').val().split('\\').pop();
        let nextSibling = e.target.nextElementSibling;
        nextSibling.innerText = fileName;
    })

    // Toggle PIN visibility on hover.
    $('#toggle_pin_view').on('mouseover mouseleave', () => {
        const pinField = $('#DASHBOARD_PIN');
        pinField.prop('type') === 'text' ? pinField.prop('type', 'password') : pinField.prop('type', 'text');
        $('#toggle_pin_view').toggleClass('icon-eye');
        $('#toggle_pin_view').toggleClass('icon-eye-off');
    });

});


// Tooltip descriptions for general settings.
$('#WEBSERVER_PORT_TOOLTIP').attr('data-original-title', 'The port used by the web server.<br>Changing this, the web interface will be available on another port. Example:<br>http://[raspberry_pi_ip]:8080<br><br>Default setting: 8080');
$('#DASHBOARD_PIN_TOOLTIP').attr('data-original-title', 'The PIN code for locking the web interface from unwanted access.<br>Only 4 to 8 digits are allowed.<br>Enable or disable the PIN Lock feature using the checkbox below.');
$('#DEVICE_ID_TOOLTIP').attr('data-original-title', 'The device ID of your microphone.<br>This audio device will be used for the music reactive effects.');
$('#DEFAULT_SAMPLE_RATE_TOOLTIP').attr('data-original-title', 'The sample rate of your microphone.<br>You can find it inside the console output.<br><br>Common values are 44100 or 48000.');
$('#MIN_FREQUENCY_TOOLTIP').attr('data-original-title', 'The minimum frequency supported by your microphone.<br>This will increase the quality of your effects.<br><br>Default setting: 50');
$('#MAX_FREQUENCY_TOOLTIP').attr('data-original-title', 'The maximum frequency supported by your microphone.<br>This will increase the quality of your effects.<br><br>Default setting: 16000');
$('#MIN_VOLUME_THRESHOLD_TOOLTIP').attr('data-original-title', 'The minimum volume level of your microphone that has to be reached before the program will recognize the audio signal.<br>It filters background noises and reduces the rate of false triggers.<br><br>Default setting: 0.001');
$('#N_ROLLING_HISTORY_TOOLTIP').attr('data-original-title', 'The amount of audio snapshots that will be stored for the calculation of the rhythm.<br><br>Default setting: 4');
$('#FRAMES_PER_BUFFER_TOOLTIP').attr('data-original-title', 'The buffer size of the audio signal.<br>More buffer frames cause lower frame rates, but higher effect quality.<br>Less buffer frames cause high frame rates, but lower effect quality.<br><br>Default setting: 512');
$('#N_FFT_BINS_TOOLTIP').attr('data-original-title', 'The amount of slices that the audio spectrum will be divided into.<br><br>Default setting: 24');
$('#LOG_LEVEL_CONSOLE_TOOLTIP').attr('data-original-title', 'The logging verbosity level in the console.<br><br>Default setting: info');
$('#LOG_LEVEL_FILE_TOOLTIP').attr('data-original-title', 'The logging verbosity level in a log file.<br>Enable or disable file logging using the checkbox below.<br><br>Use this only for debugging.<br>File logging for extensive periods of time could cause SD card wear-out.<br><br>Default setting: info');
$('#MODIFY_GLOBAL_GROUP_TOOLTIP').attr('data-original-title', 'Add or remove group tags, which can be used to organize devices. Maximum 100 groups allowed.');

/**
 * @typedef {import('jquery')} $ - Type definition for jQuery.
 */

/**
 * @typedef {object} PinSettings
 * @property {string} DEFAULT_PIN
 * @property {string} USE_PIN_LOCK
 */
