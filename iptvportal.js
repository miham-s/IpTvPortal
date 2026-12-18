(function () {
    'use strict';

    var Lampa;
    var $;
    var component = 'iptvportal_lampa';
    var portalComponent = component + '_portal';
    var portalKey = component + '_portal_url';
    var defaultPortal = 'https://go.iptvportal.ru/';
    var sourceKey = component + '_source';
    var guideKey = component + '_epg_url';
    var playbackKey = component + '_playback';
    var channelTemplate = component + '_channel';
    var pageSize = 60;

    function httpUrl(value, base) {
        try {
            var url = base ? new URL(value, base) : new URL(value);
            if (/^https?:$/.test(url.protocol) && !url.username && !url.password) return url.href;
        } catch (error) {
            return '';
        }
        return '';
    }

    function portalUrl() {
        var url = httpUrl(Lampa.Storage.get(portalKey, ''));
        return /^https:\/\//.test(url) ? url : defaultPortal;
    }

    function openPortal() {
        var url = portalUrl();
        if (new URL(url).origin === window.location.origin) return openInBrowser(url);
        Lampa.Activity.push({ component: portalComponent, title: 'IPTVPORTAL', url: '', page: 1 });
    }

    function openInBrowser(url) {
        if (Lampa.Platform.is('android') && Lampa.Android && window.AndroidJS && typeof window.AndroidJS.openBrowser === 'function') {
            Lampa.Android.openBrowser(url);
        } else {
            window.open(url, '_blank', 'noopener,noreferrer');
        }
    }

    function PortalScreen() {
        var root = $('<div class="layer--wheight" style="display:flex;flex-direction:column;min-height:0"></div>');
        var controls = $('<div style="display:flex;flex-wrap:wrap"></div>');
        var close = $('<div class="settings-param selector">Вернуться в Lampa</div>');
        var focusFrame = $('<div class="settings-param selector">Управлять порталом</div>');
        var browser = $('<div class="settings-param selector">Открыть в браузере</div>');
        var frame = $('<iframe title="IPTVPORTAL" allow="autoplay; encrypted-media; fullscreen" allowfullscreen referrerpolicy="no-referrer" style="flex:1 1 0;min-height:0;width:100%;border:0"></iframe>');
        var url = portalUrl();
        var last = close[0];

        close.on('hover:enter', function () { Lampa.Activity.backward(); });
        focusFrame.on('hover:enter', function () { frame[0].focus(); });
        browser.on('hover:enter', function () { openInBrowser(url); });
        controls.append(close, focusFrame, browser);
        controls.find('.selector').on('hover:focus', function () { last = this; });

        this.create = function () {
            frame.attr('src', url);
            root.append(controls, frame);
            return root;
        };
        this.render = function (native) { return native ? root[0] : root; };
        this.start = function () {
            Lampa.Controller.add('content', {
                toggle: function () {
                    Lampa.Controller.collectionSet(controls);
                    Lampa.Controller.collectionFocus(last, controls);
                },
                left: function () { Navigator.move('left'); },
                right: function () { Navigator.move('right'); },
                back: function () { Lampa.Activity.backward(); }
            });
            Lampa.Controller.toggle('content');
        };
        this.destroy = function () { root.remove(); };
    }

    function attributes(text) {
        var result = Object.create(null);
        text.replace(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s]+))/g, function (_, key, double, single, plain) {
            result[key.toLowerCase()] = double || single || plain || '';
            return '';
        });
        return result;
    }

    function parsePlaylist(text, base) {
        var lines = text.trim().split(/\r\n|\n|\r/);
        if (!/^#EXTM3U(?:\s|$)/i.test(lines[0])) {
            throw new Error('Сервер вернул файл без заголовка #EXTM3U. Проверьте ссылку на плейлист.');
        }

        var header = attributes(lines[0]);
        var guide = (header['x-tvg-url'] || header['url-tvg'] || header['tvg-url'] || '').split(',').map(function (value) {
            return value.trim() && httpUrl(value.trim(), base);
        }).filter(Boolean)[0] || '';
        var channels = [];
        var metadata = null;
        for (var index = 1; index < lines.length; index++) {
            var line = lines[index].trim();
            if (!line) continue;
            if (/^#EXT-X-/i.test(line)) {
                throw new Error('Эта ссылка ведёт на HLS-поток. Укажите M3U со списком каналов.');
            }
            if (/^#EXTINF:/i.test(line)) {
                // Запятая в кавычках относится к атрибуту, а запятые после разделителя остаются в названии.
                var match = line.match(/^#EXTINF:((?:"[^"]*"|'[^']*'|[^,"'])*)(?:,(.*))?$/i);
                var tags = attributes(match ? match[1] : '');
                metadata = {
                    title: (match && match[2] || tags['tvg-name'] || '').trim(),
                    guideId: (tags['tvg-id'] || '').trim(),
                    guideName: (tags['tvg-name'] || '').trim(),
                    group: (tags['group-title'] || '').trim(),
                    cas: /^(?:ares|iptvportal)$/i.test(tags['iptvportal-cas'] || '')
                };
            } else if (/^#EXTGRP:/i.test(line)) {
                if (!metadata) metadata = { title: '', group: '' };
                metadata.group = line.slice(8).trim();
            } else if (line.charAt(0) !== '#') {
                // Ссылки с отдельными заголовками плеера требуют другого формата интеграции.
                var url = /[|\s]/.test(line) ? '' : httpUrl(line, base);
                if (url) {
                    channels.push({
                        index: channels.length,
                        title: metadata && metadata.title || 'Канал ' + (channels.length + 1),
                        group: metadata && metadata.group || 'Без группы',
                        guideId: metadata && metadata.guideId,
                        guideName: metadata && metadata.guideName,
                        cas: !!(metadata && metadata.cas),
                        url: url
                    });
                }
                metadata = null;
            }
        }
        if (!channels.length) throw new Error('В плейлисте нет каналов с прямыми HTTP(S)-ссылками.');
        return { channels: channels, guide: guide };
    }

    function xmltvTime(value) {
        var match = (value || '').trim().match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*(?:([+-])(\d{2})(\d{2})|UTC|GMT|Z)?$/i);
        if (!match) return NaN;
        var offset = match[7] ? (Number(match[8]) * 60 + Number(match[9])) * (match[7] === '-' ? -1 : 1) : 0;
        return Date.UTC(+match[1], +match[2] - 1, +match[3], +match[4], +match[5], +(match[6] || 0)) - offset * 60000;
    }

    function normalizeName(value) {
        return (value || '').trim().toLowerCase().replace(/\s+/g, ' ');
    }

    function parseGuide(text, channels) {
        var xml = new DOMParser().parseFromString(text, 'application/xml');
        if (!xml.documentElement || xml.documentElement.localName !== 'tv' || xml.getElementsByTagName('parsererror').length) {
            throw new Error('Сервер EPG не вернул программу в формате XMLTV.');
        }

        var names = Object.create(null);
        var ids = Object.create(null);
        Array.prototype.forEach.call(xml.getElementsByTagName('channel'), function (channel) {
            var id = channel.getAttribute('id');
            if (!id) return;
            ids[id] = true;
            Array.prototype.forEach.call(channel.getElementsByTagName('display-name'), function (name) {
                var normalized = normalizeName(name.textContent);
                if (normalized) names[normalized] = names[normalized] === undefined || names[normalized] === id ? id : null;
            });
        });

        var result = Object.create(null);
        var wanted = Object.create(null);
        channels.forEach(function (channel) {
            var id = channel.guideId;
            var byName = names[normalizeName(channel.guideName || channel.title)];
            if (id && !ids[id] && byName) id = byName;
            id = id || byName;
            if (id) {
                if (!wanted[id]) wanted[id] = [];
                wanted[id].push(channel.index);
                result[channel.index] = [];
            }
        });

        var now = Date.now();
        Array.prototype.forEach.call(xml.getElementsByTagName('programme'), function (programme) {
            var matches = wanted[programme.getAttribute('channel')];
            if (!matches) return;
            var start = xmltvTime(programme.getAttribute('start'));
            var stop = xmltvTime(programme.getAttribute('stop'));
            var title = programme.getElementsByTagName('title')[0];
            if (!title || !isFinite(start) || !(stop > start) || stop <= now || start > now + 24 * 3600000) return;
            var entry = { start: start, stop: stop, title: title.textContent.trim() };
            matches.forEach(function (index) { result[index].push(entry); });
        });
        Object.keys(result).forEach(function (index) { result[index].sort(function (a, b) { return a.start - b.start; }); });
        return result;
    }

    function readGuide(buffer) {
        var bytes = new Uint8Array(buffer);
        if (bytes[0] === 31 && bytes[1] === 139) {
            if (typeof window.DecompressionStream !== 'function') {
                return Promise.reject(new Error('Укажите ссылку на XMLTV без gzip. Эта версия Lampa не распаковывает .gz.'));
            }
            var stream = new Blob([buffer]).stream().pipeThrough(new window.DecompressionStream('gzip'));
            var reader = stream.getReader();
            var chunks = [];
            var size = 0;
            function readChunk() {
                return reader.read().then(function (chunk) {
                    if (chunk.done) return new Blob(chunks).arrayBuffer().then(decodeXml);
                    size += chunk.value.byteLength;
                    if (size > 64 * 1024 * 1024) {
                        reader.cancel();
                        throw new Error('XMLTV после распаковки превышает 64 МБ.');
                    }
                    chunks.push(chunk.value);
                    return readChunk();
                });
            }
            return readChunk();
        }
        return Promise.resolve(decodeXml(buffer));
    }

    function decodeXml(buffer) {
        var bytes = new Uint8Array(buffer);
        var bom = bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le' : bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' : '';
        var declared = /<\?xml[^>]+encoding\s*=\s*["']([\w-]+)["']/i.exec(String.fromCharCode.apply(null, bytes.subarray(0, 256)));
        if (typeof TextDecoder === 'function') return new TextDecoder(bom || (declared && declared[1]) || 'utf-8').decode(bytes);
        // Старые ТВ могут декодировать XMLTV через FileReader.
        return new Promise(function (resolve, reject) {
            var reader = new FileReader();
            reader.onload = function () { resolve(reader.result); };
            reader.onerror = function () { reject(new Error('Не удалось прочитать XMLTV.')); };
            reader.readAsText(new Blob([buffer]), bom || (declared && declared[1]) || 'utf-8');
        });
    }

    function formatTime(value) {
        var date = new Date(value);
        return ('0' + date.getHours()).slice(-2) + ':' + ('0' + date.getMinutes()).slice(-2);
    }

    function drawPlayerItem(item, data) {
        item.find('.selectbox-item__title').text(data.title);
    }

    function playerItem(channel) {
        return { title: channel.title, url: channel.url, tv: true, template: channelTemplate, onDraw: drawPlayerItem };
    }

    function usePortal(channel) {
        return channel.cas || Lampa.Storage.get(playbackKey, '') === 'portal';
    }

    function Screen() {
        var screen = this;
        var scroll = new Lampa.Scroll({ mask: true, over: true });
        var channels = [];
        var group = null;
        var query = '';
        var page = 0;
        var last;
        var request;
        var loadedSource = '';
        var guideRequest;
        var guideDocument = Object.create(null);
        var playlistGuide = '';
        var guideMessage = '';
        var destroyed = false;
        var message = '';

        function ownsController() {
            var activity = Lampa.Activity.active();
            return !destroyed && activity && activity.activity === screen.activity;
        }

        function focus() {
            var html = scroll.render();
            Lampa.Controller.collectionSet(html);
            Lampa.Controller.collectionFocus(last || false, html);
        }

        function row(title, action, detail, longPress) {
            var item = $('<div class="settings-param selector"><div class="settings-param__name"></div></div>');
            item.find('.settings-param__name').text(title);
            if (detail) item.append($('<div class="settings-param__descr"></div>').text(detail));
            if (longPress) item.on('hover:long', longPress);
            item.on('hover:enter', action).on('hover:focus', function () {
                last = item[0];
                scroll.update(item, true);
            });
            scroll.append(item);
        }

        function status(text) {
            scroll.append($('<div class="settings-param"></div>').text(text));
        }

        function redraw() {
            last = null;
            scroll.clear();
            scroll.reset();
            row('Путь списка каналов (M3U/M3U8)', editSource);
            row('Путь телепрограммы (XMLTV)', editGuide);
            if (source()) row('Обновить каналы и EPG', load);
            row('Открыть портал IPTVPORTAL (ARES CAS)', openPortal);
            row('Адрес абонентского портала', editPortal);
            row('Открыть IPTVPORTAL в браузере', function () { openInBrowser(portalUrl()); });
            if (message) status(message);
            if (guideMessage) status(guideMessage);

            if (channels.length) {
                row('Группа · ' + (group === null ? 'Все каналы' : group), chooseGroup);
                row(query ? 'Поиск · ' + query : 'Найти канал', search);

                var filtered = channels.filter(function (channel) {
                    return (group === null || channel.group === group) && channel.title.toLowerCase().indexOf(query.toLowerCase()) >= 0;
                });
                var views = Math.ceil(filtered.length / pageSize);
                if (!views) status('Каналы не найдены.');
                else if (views > 1) status('Страница ' + (page + 1) + ' из ' + views + ' · Каналов: ' + filtered.length);

                if (page > 0) row('Предыдущая страница', function () { page--; redraw(); });
                var visible = filtered.slice(page * pageSize, (page + 1) * pageSize);
                visible.forEach(function (channel) {
                    var now = Date.now();
                    var schedule = guideDocument[channel.index] || [];
                    var current = schedule.find(function (program) { return program.start <= now && program.stop > now; });
                    var next = schedule.find(function (program) { return program.start > now; });
                    var summary = [current && 'Сейчас · ' + current.title, next && formatTime(next.start) + ' · ' + next.title].filter(Boolean).join('   ');
                    if (usePortal(channel)) summary = ['Просмотр через IPTVPORTAL', summary].filter(Boolean).join('   ');
                    row(channel.title, function () {
                        if (usePortal(channel)) return openPortal();
                        var data = playerItem(channel);
                        data.playlist = visible.filter(function (entry) { return !usePortal(entry); }).map(playerItem);
                        Lampa.Player.play(data);
                        if (typeof Lampa.Player.playlist === 'function') Lampa.Player.playlist(data.playlist);
                    }, summary, function () { showPrograms(channel); });
                });
                if (page + 1 < views) row('Следующая страница', function () { page++; redraw(); });
            }

            var enabled = Lampa.Controller.enabled();
            if (ownsController() && enabled && enabled.name === 'content') focus();
        }

        function showPrograms(channel) {
            var schedule = guideDocument[channel.index] || [];
            if (!schedule.length) return Lampa.Noty.show('Для канала нет передач на ближайшие сутки.');
            Lampa.Select.show({
                title: 'Телепрограмма · ' + channel.title,
                items: schedule.map(function (program) {
                    return { title: formatTime(program.start) + ' · ' + program.title, template: channelTemplate, noenter: true };
                }),
                onDraw: drawPlayerItem,
                onBack: function () { Lampa.Controller.toggle('content'); }
            });
        }

        function source() {
            return Lampa.Storage.get(sourceKey, '');
        }

        function editGuide() {
            Lampa.Input.edit({ title: 'Адрес телепрограммы XMLTV или XMLTV.GZ', value: Lampa.Storage.get(guideKey, ''), free: true, nosave: true }, function (value) {
                if (typeof value !== 'string' || !ownsController()) return;
                value = value.trim();
                var url = value && httpUrl(value);
                if (value && !url) Lampa.Noty.show('Укажите полный HTTP(S)-адрес телепрограммы.');
                else {
                    if (Lampa.Storage.get(guideKey, '') !== url) guideDocument = Object.create(null);
                    Lampa.Storage.set(guideKey, url);
                    loadGuide();
                }
                Lampa.Controller.toggle('content');
            });
        }

        function editPortal() {
            Lampa.Input.edit({ title: 'HTTPS-адрес портала оператора', value: portalUrl(), free: true, nosave: true, nomic: true }, function (value) {
                if (typeof value !== 'string' || !ownsController()) return;
                value = value.trim();
                var url = value && httpUrl(value);
                if (value && !/^https:\/\//.test(url)) Lampa.Noty.show('Укажите HTTPS-адрес IPTVPORTAL без логина и пароля.');
                else Lampa.Storage.set(portalKey, url);
                Lampa.Controller.toggle('content');
            });
        }

        function editSource() {
            Lampa.Input.edit({ title: 'Ссылка на M3U/M3U8 от оператора', value: source(), free: true, nosave: true, nomic: true }, function (value) {
                if (typeof value !== 'string' || !ownsController()) return;
                value = value.trim();
                var url = value && httpUrl(value);
                if (value && !url) {
                    Lampa.Noty.show('Укажите полный HTTP(S)-адрес плейлиста.');
                } else {
                    if (url !== source()) channels = [];
                    Lampa.Storage.set(sourceKey, url);
                    load();
                }
                Lampa.Controller.toggle('content');
            });
        }

        function search() {
            Lampa.Input.edit({ title: 'Название канала', value: query, free: true, nosave: true }, function (value) {
                if (typeof value !== 'string' || !ownsController()) return;
                query = value.trim();
                page = 0;
                redraw();
                Lampa.Controller.toggle('content');
            });
        }

        function chooseGroup() {
            var names = Object.keys(channels.reduce(function (groups, channel) {
                groups[channel.group] = true;
                return groups;
            }, Object.create(null))).sort(function (left, right) { return left.localeCompare(right); });
            var items = [null].concat(names).map(function (name) {
                return {
                    title: name === null ? 'Все каналы' : name,
                    value: name,
                    selected: name === group,
                    html: $('<div class="selectbox-item selector"><div class="selectbox-item__title"></div></div>')
                };
            });
            Lampa.Select.show({
                title: 'Группы каналов',
                items: items,
                onDraw: function (item, data) { item.find('.selectbox-item__title').text(data.value === null ? 'Все каналы' : data.value); },
                onSelect: function (item) {
                    group = item.value;
                    page = 0;
                    redraw();
                    Lampa.Controller.toggle('content');
                },
                onBack: function () { Lampa.Controller.toggle('content'); }
            });
        }

        function load() {
            if (request) request.abort();
            if (guideRequest) guideRequest.abort();
            guideRequest = null;
            guideMessage = '';
            var url = httpUrl(source());
            if (loadedSource !== url) {
                channels = [];
                guideDocument = Object.create(null);
                playlistGuide = '';
            }
            if (!url) {
                request = null;
                message = source() ? 'Укажите полный HTTP(S)-адрес списка каналов.' : '';
                redraw();
                return;
            }

            var xhr = new XMLHttpRequest();
            request = xhr;
            message = 'Загрузка плейлиста…';
            redraw();

            function finish(error) {
                if (destroyed || request !== xhr) return;
                request = null;
                message = error || '';
                redraw();
            }

            xhr.onload = function () {
                if (destroyed || request !== xhr) return;
                if (xhr.status < 200 || xhr.status >= 300) return finish('Сервер плейлиста ответил HTTP ' + xhr.status + '.');
                try {
                    var playlist = parsePlaylist(xhr.responseText, xhr.responseURL || url);
                    loadedSource = url;
                    channels = playlist.channels;
                    playlistGuide = playlist.guide;
                    guideDocument = Object.create(null);
                    group = null;
                    page = 0;
                } catch (error) {
                    return finish(error.message);
                }
                finish();
                loadGuide();
            };
            xhr.onerror = function () { finish('Плейлист недоступен. Проверьте ссылку, сеть оператора и CORS.'); };
            xhr.ontimeout = function () { finish('Сервер плейлиста не ответил вовремя.'); };

            try {
                xhr.open('GET', url, true);
                xhr.timeout = 20000;
                xhr.send();
            } catch (error) {
                finish('Не удалось отправить запрос к плейлисту.');
            }
        }

        function loadGuide() {
            if (guideRequest) guideRequest.abort();
            guideRequest = null;
            guideMessage = '';
            var configured = Lampa.Storage.get(guideKey, '');
            var url = configured ? httpUrl(configured) : playlistGuide;
            if (!url || !channels.length) {
                if (configured && !url) guideMessage = 'Укажите полный HTTP(S)-адрес телепрограммы.';
                redraw();
                return;
            }

            var xhr = new XMLHttpRequest();
            guideRequest = xhr;
            guideMessage = 'Загрузка телепрограммы…';
            redraw();
            function finish(error, guide) {
                if (destroyed || guideRequest !== xhr) return;
                guideRequest = null;
                if (guide) guideDocument = guide;
                guideMessage = error || '';
                redraw();
            }

            xhr.onload = function () {
                if (destroyed || guideRequest !== xhr) return;
                if (xhr.status < 200 || xhr.status >= 300) return finish('Сервер EPG ответил HTTP ' + xhr.status + '.');
                Promise.resolve().then(function () {
                    return readGuide(xhr.response);
                }).then(function (text) {
                    if (!destroyed && guideRequest === xhr) finish('', parseGuide(text, channels));
                }).catch(function (error) { finish(error.message || 'Не удалось прочитать XMLTV.'); });
            };
            xhr.onprogress = function (event) {
                if (event.loaded > 64 * 1024 * 1024) {
                    xhr.abort();
                    finish('Размер XMLTV превышает 64 МБ.');
                }
            };
            xhr.onerror = function () { finish('EPG недоступен. Проверьте адрес и CORS.'); };
            xhr.ontimeout = function () { finish('Сервер EPG не ответил вовремя.'); };
            try {
                xhr.open('GET', url, true);
                xhr.responseType = 'arraybuffer';
                xhr.timeout = 30000;
                xhr.send();
            } catch (error) {
                finish('Не удалось отправить запрос к EPG.');
            }
        }

        this.create = function () { scroll.minus(); load(); return scroll.render(); };
        this.render = function (native) {
            var rendered = scroll.render();
            return native ? rendered[0] : rendered;
        };
        this.start = function () {
            Lampa.Controller.add('content', {
                toggle: focus,
                up: function () {
                    if (Navigator.canmove('up')) Navigator.move('up');
                    else Lampa.Controller.toggle('head');
                },
                down: function () { Navigator.move('down'); },
                left: function () { Lampa.Controller.toggle('menu'); },
                back: function () { Lampa.Activity.backward(); }
            });
            Lampa.Controller.toggle('content');
        };
        this.destroy = function () {
            destroyed = true;
            if (request) request.abort();
            if (guideRequest) guideRequest.abort();
            scroll.destroy();
        };
        this.reloadPlaylist = load;
        this.reloadGuide = function () {
            guideDocument = Object.create(null);
            loadGuide();
        };
        this.redrawChannels = redraw;
    }

    var icon = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg>';

    function addMenuItem(attempt) {
        if ($('.menu .menu__list .iptvportal-lampa-menu').length) return;
        var menu = $('.menu .menu__list').eq(0);
        if (!menu.length) {
            if (attempt < 50) window.setTimeout(function () { addMenuItem(attempt + 1); }, 200);
            return;
        }
        var item = $('<li class="menu__item selector iptvportal-lampa-menu"><div class="menu__ico"></div><div class="menu__text">IpTvPortal</div></li>');
        item.find('.menu__ico').html(icon);
        item.on('hover:enter', function () {
            var active = Lampa.Activity.active();
            if (active && active.component === component) Lampa.Controller.toggle('content');
            else Lampa.Activity.push({ component: component, title: 'IpTvPortal', url: '', page: 1 });
        });
        menu.append(item);
    }

    function activeScreen(method) {
        var current = Lampa.Activity.active();
        var screen = current && current.activity && current.activity.component;
        if (current && current.component === component && screen && typeof screen[method] === 'function') screen[method]();
    }

    function registerSettings() {
        if (!Lampa.SettingsApi) return;
        Lampa.SettingsApi.addComponent({ component: component, name: 'IpTvPortal', icon: icon });
        [
            { key: sourceKey, label: 'Путь списка каналов', description: 'HTTP(S)-адрес M3U/M3U8', reload: 'reloadPlaylist' },
            { key: guideKey, label: 'Путь телепрограммы (EPG)', description: 'HTTP(S)-адрес XMLTV или XMLTV.GZ. Если поле пустое, берётся x-tvg-url из M3U.', reload: 'reloadGuide' },
            { key: portalKey, label: 'Адрес абонентского портала', description: 'HTTPS-адрес веб-клиента оператора для просмотра через IPTVPORTAL.' }
        ].forEach(function (setting) {
            Lampa.SettingsApi.addParam({
                component: component,
                param: { name: setting.key, type: 'input', values: '', default: '' },
                field: { name: setting.label, description: setting.description },
                onChange: function (value) {
                    var input = typeof value === 'string' ? value.trim() : '';
                    var url = input && httpUrl(input);
                    if (input && (!url || setting.key === portalKey && !/^https:\/\//.test(url))) {
                        Lampa.Noty.show(setting.key === portalKey ? 'Укажите HTTPS-адрес абонентского портала.' : 'Укажите полный HTTP(S)-адрес.');
                    }
                    if (setting.reload) activeScreen(setting.reload);
                }
            });
        });
        Lampa.SettingsApi.addParam({
            component: component,
            param: { name: playbackKey, type: 'select', values: { direct: 'Плеер Lampa', portal: 'Портал IPTVPORTAL (ARES CAS)' }, default: 'direct' },
            field: { name: 'Плеер для списка каналов', description: 'В режиме ARES CAS канал выбирается в окне оператора.' },
            onChange: function () { activeScreen('redrawChannels'); }
        });
    }

    function startPlugin(attempt) {
        if (window.iptvportal_lampa_ready) return;
        Lampa = window.Lampa;
        $ = window.jQuery || window.$;
        if (!Lampa || !$ || !Lampa.Template || !Lampa.Component || !Lampa.Activity || !Lampa.Listener || !Lampa.Scroll) {
            if (attempt < 120) window.setTimeout(function () { startPlugin(attempt + 1); }, 250);
            return;
        }

        Lampa.Template.add(channelTemplate, '<div class="selectbox-item selector"><div class="selectbox-item__title"></div></div>');
        Lampa.Component.add(component, Screen);
        Lampa.Component.add(portalComponent, PortalScreen);
        registerSettings();
        window.iptvportal_lampa_ready = true;
        if (window.appready) addMenuItem(0);
        else Lampa.Listener.follow('app', function (event) {
            if (event && event.type === 'ready') addMenuItem(0);
        });
    }

    startPlugin(0);
})();
