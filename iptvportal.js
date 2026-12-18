(function () {
    'use strict';

    if (window.iptvportal_lampa_ready) return;
    window.iptvportal_lampa_ready = true;

    var Lampa = window.Lampa;
    var component = 'iptvportal_lampa';
    var portalComponent = component + '_portal';
    var portalKey = component + '_portal_url';
    var defaultPortal = 'https://go.iptvportal.ru/';
    var sourceKey = component + '_source';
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
        return httpUrl(Lampa.Storage.get(portalKey, '')) || defaultPortal;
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

    function parsePlaylist(text, base) {
        var lines = text.trim().split(/\r\n|\n|\r/);
        if (!/^#EXTM3U(?:\s|$)/i.test(lines[0])) {
            throw new Error('Сервер вернул файл без заголовка #EXTM3U. Проверьте ссылку на плейлист.');
        }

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
                var attributes = Object.create(null);
                if (match) {
                    match[1].replace(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s]+))/g, function (_, key, double, single, plain) {
                        attributes[key.toLowerCase()] = double || single || plain || '';
                        return '';
                    });
                }
                metadata = {
                    title: (match && match[2] || attributes['tvg-name'] || '').trim(),
                    group: (attributes['group-title'] || '').trim()
                };
            } else if (/^#EXTGRP:/i.test(line)) {
                if (!metadata) metadata = { title: '', group: '' };
                metadata.group = line.slice(8).trim();
            } else if (line.charAt(0) !== '#') {
                // Ссылки с отдельными заголовками плеера требуют другого формата интеграции.
                var url = /[|\s]/.test(line) ? '' : httpUrl(line, base);
                if (url) {
                    channels.push({
                        title: metadata && metadata.title || 'Канал ' + (channels.length + 1),
                        group: metadata && metadata.group || 'Без группы',
                        url: url
                    });
                }
                metadata = null;
            }
        }
        if (!channels.length) throw new Error('В плейлисте нет каналов с прямыми HTTP(S)-ссылками.');
        return channels;
    }

    function drawPlayerItem(item, data) {
        item.find('.selectbox-item__title').text(data.title);
    }

    function playerItem(channel) {
        return { title: channel.title, url: channel.url, tv: true, template: channelTemplate, onDraw: drawPlayerItem };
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

        function row(title, action) {
            var item = $('<div class="settings-param selector"><div class="settings-param__name"></div></div>');
            item.find('.settings-param__name').text(title);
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
            row('Открыть IPTVPORTAL', function () {
                if (new URL(portalUrl()).origin === window.location.origin) return openInBrowser(portalUrl());
                Lampa.Activity.push({ component: portalComponent, title: 'IPTVPORTAL', url: '', page: 1 });
            });
            row('Адрес портала оператора', editPortal);
            row('Открыть IPTVPORTAL в браузере', function () { openInBrowser(portalUrl()); });
            row('Ссылка на M3U для открытых каналов', editSource);
            if (source()) row('Обновить M3U', load);
            if (message) status(message);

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
                    row(channel.title, function () {
                        var data = playerItem(channel);
                        data.playlist = visible.map(playerItem);
                        Lampa.Player.play(data);
                    });
                });
                if (page + 1 < views) row('Следующая страница', function () { page++; redraw(); });
            }

            if (ownsController() && Lampa.Controller.enabled().name === 'content') focus();
        }

        function source() {
            return Lampa.Storage.get(sourceKey, '');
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
            var url = httpUrl(source());
            if (!url) {
                request = null;
                message = '';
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
                    channels = parsePlaylist(xhr.responseText, xhr.responseURL || url);
                    group = null;
                    page = 0;
                } catch (error) {
                    return finish(error.message);
                }
                finish();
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

        this.create = function () { scroll.minus(); load(); };
        this.render = function (native) { return scroll.render(native); };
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
            scroll.destroy();
        };
    }

    function addMenuItem() {
        if ($('.menu .menu__list .iptvportal-lampa-menu').length) return;
        var item = $('<li class="menu__item selector iptvportal-lampa-menu"><div class="menu__ico"><svg><use xlink:href="#sprite-tv"></use></svg></div><div class="menu__text">IpTvPortal</div></li>');
        item.on('hover:enter', function () {
            var active = Lampa.Activity.active();
            if (active && active.component === component) Lampa.Controller.toggle('content');
            else Lampa.Activity.push({ component: component, title: 'IpTvPortal', url: '', page: 1 });
        });
        $('.menu .menu__list').eq(0).append(item);
    }

    Lampa.Template.add(channelTemplate, '<div class="selectbox-item selector"><div class="selectbox-item__title"></div></div>');
    Lampa.Component.add(component, Screen);
    Lampa.Component.add(portalComponent, PortalScreen);
    if (window.appready) addMenuItem();
    else Lampa.Listener.follow('app', function (event) {
        if (event.type === 'ready') addMenuItem();
    });
})();
