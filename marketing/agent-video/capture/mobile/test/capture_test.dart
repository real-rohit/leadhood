// Renders the real VentaIQ AI Agent phone screen (the app's own widgets) with the AI Agent
// video's demo data, as PNGs at phone resolution.
//
//   node export-fixtures.mjs
//   TZ=Asia/Kolkata flutter test test/capture_test.dart      # writes out/*.png at 3x
//
// Only the API and the signed-in user are replaced; every widget, theme and string is the app's.
import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';
import 'package:ventaiq_mobile/core/i18n/app_text.dart';
import 'package:ventaiq_mobile/core/models/models.dart';
import 'package:ventaiq_mobile/core/providers/app_providers.dart';
import 'package:ventaiq_mobile/core/services/api_service.dart';
import 'package:ventaiq_mobile/core/theme/app_theme.dart';
import 'package:ventaiq_mobile/features/assistant/agent_screen.dart';
import 'package:ventaiq_mobile/l10n/gen/app_localizations.dart';

const _phoneLogical = Size(412, 892);
const _dpr = 3.0;
const _statusBarInset = 32.0;
const _app = '../../../../mobile';

late Map<String, dynamic> demo;
final requests = <String>[];

/// Moves every ISO timestamp by whole days so "today" in the story is today on this machine.
Object? _rebase(Object? v, Duration shift) {
  if (v is Map) return <String, dynamic>{for (final e in v.entries) e.key.toString(): _rebase(e.value, shift)};
  if (v is List) return v.map((e) => _rebase(e, shift)).toList();
  if (v is String && RegExp(r'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}').hasMatch(v)) {
    final d = DateTime.tryParse(v);
    if (d != null) return d.add(shift).toUtc().toIso8601String();
  }
  if (v is String && RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(v)) {
    final d = DateTime.tryParse(v);
    if (d != null) {
      final n = d.add(shift);
      return '${n.year.toString().padLeft(4, '0')}-${n.month.toString().padLeft(2, '0')}-${n.day.toString().padLeft(2, '0')}';
    }
  }
  return v;
}

Future<void> _loadFont(String family, List<String> files) async {
  final loader = FontLoader(family);
  for (final f in files) {
    final bytes = File(f).readAsBytesSync();
    loader.addFont(Future.value(ByteData.view(Uint8List.fromList(bytes).buffer)));
  }
  await loader.load();
}

/// Which thread the phone shows.
String scene = 'member';

ApiService _demoApi() {
  final api = ApiService();
  api.dio.options.baseUrl = 'https://demo.invalid/api';
  api.dio.interceptors.insert(
    0,
    InterceptorsWrapper(onRequest: (options, handler) {
      final path = options.path.replaceFirst(RegExp(r'^https?://[^/]+/api'), '');
      requests.add('${options.method} $path');
      Object? body;
      if (path == '/assistant/status') {
        body = demo['status'];
      } else if (path == '/assistant/briefing') {
        body = demo['briefing'];
      } else if (path == '/assistant/messages' && options.method == 'GET') {
        final base = (demo['messages'] as Map)['messages'] as List;
        body = {
          'messages': scene == 'lead' ? [...base, ...(demo['whoFirst'] as List)] : base,
        };
      } else if (path == '/assistant/nudges') {
        body = demo['nudges'];
      } else if (path.startsWith('/assistant/')) {
        body = <String, dynamic>{'ok': true};
      } else if (path == '/auth/me') {
        body = {'id': 'u-saurabh', 'name': 'Saurabh', 'role': 'agent', 'organizationId': 'org-demo', 'appConfig': {'aiAgent': true}};
      } else {
        body = options.method == 'GET' ? <dynamic>[] : <String, dynamic>{};
      }
      handler.resolve(Response(requestOptions: options, statusCode: 200, data: body));
    }),
  );
  return api;
}

Future<void> _settle(WidgetTester tester, {int rounds = 14}) async {
  for (var i = 0; i < rounds; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 120)));
    await tester.pump(const Duration(milliseconds: 150));
  }
}

Future<void> _png(WidgetTester tester, String name) async {
  final boundary = tester.renderObject<RenderRepaintBoundary>(find.byKey(const ValueKey('shot')));
  await tester.runAsync(() async {
    final image = await boundary.toImage(pixelRatio: _dpr);
    final png = await image.toByteData(format: ui.ImageByteFormat.png);
    File('out/$name.png').writeAsBytesSync(png!.buffer.asUint8List());
  });
}

Future<void> _mount(WidgetTester tester, Widget screen) async {
  tester.view.physicalSize = _phoneLogical * _dpr;
  tester.view.devicePixelRatio = _dpr;
  tester.view.padding = FakeViewPadding(top: _statusBarInset * _dpr, bottom: 16 * _dpr);
  addTearDown(tester.view.reset);
  final user = User(id: 'u-saurabh', name: 'Saurabh', email: 'saurabh@demo.ventaiq.in', role: 'agent', token: 'demo', organizationId: 'org-demo');
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        apiServiceProvider.overrideWithValue(_demoApi()),
        userProvider.overrideWith((ref) => user),
      ],
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: AppTheme.lightTheme,
        themeMode: ThemeMode.light,
        localizationsDelegates: const [...AppLocalizations.localizationsDelegates],
        supportedLocales: AppLocalizations.supportedLocales,
        locale: const Locale('en'),
        home: RepaintBoundary(key: const ValueKey('shot'), child: Scaffold(body: screen)),
      ),
    ),
  );
  await _settle(tester);
}

Future<void> _teardown(WidgetTester tester) async {
  await tester.pumpWidget(const SizedBox());
  for (var i = 0; i < 3; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 300)));
    await tester.pump(const Duration(seconds: 11));
  }
}

/// Scrolls the agent thread by [dy] logical pixels (positive = further down).
Future<void> _scrollBy(WidgetTester tester, double dy) async {
  final scrollable = find.byType(Scrollable).evaluate().map((e) => (e as StatefulElement).state as ScrollableState).where((s) => s.position.axis == Axis.vertical).reduce(
        (a, b) => a.position.maxScrollExtent - a.position.minScrollExtent >= b.position.maxScrollExtent - b.position.minScrollExtent ? a : b,
      );
  scrollable.position.jumpTo((scrollable.position.pixels + dy).clamp(scrollable.position.minScrollExtent, scrollable.position.maxScrollExtent));
  await _settle(tester, rounds: 6);
}

void main() {
  setUpAll(() async {
    sqfliteFfiInit();
    databaseFactory = databaseFactoryFfi;
    await initializeDateFormatting();
    AppText.useJson([
      File('$_app/assets/task_engine/messages.json').readAsStringSync(),
      File('$_app/assets/i18n/app.json').readAsStringSync(),
    ]);

    final raw = jsonDecode(File('test/fixtures.json').readAsStringSync()) as Map<String, dynamic>;
    final storyNow = DateTime.parse(raw['now'] as String).toLocal();
    final today = DateTime.now();
    final shiftDays = DateTime(today.year, today.month, today.day).difference(DateTime(storyNow.year, storyNow.month, storyNow.day)).inDays;
    demo = _rebase(raw, Duration(days: shiftDays)) as Map<String, dynamic>;

    const fonts = '../../../launch-video/assets/fonts';
    final roboto = ['$fonts/Roboto-400.ttf', '$fonts/Roboto-500.ttf', '$fonts/Roboto-600.ttf', '$fonts/Roboto-700.ttf'];
    // Inter / Fraunces (the token fonts) are not bundled in the app, so a phone falls back to
    // Roboto; the capture does the same by registering Roboto under those names.
    for (final family in ['Roboto', AppTokens.fontBody, AppTokens.fontHeading]) {
      await _loadFont(family, roboto);
    }
    final sdk = Platform.environment['FLUTTER_ROOT'] ?? '';
    await _loadFont('MaterialIcons', ['$sdk/bin/cache/artifacts/material_fonts/MaterialIcons-Regular.otf']);
    Directory('out').createSync(recursive: true);
  });

  tearDownAll(() => File('out/requests.log').writeAsStringSync(requests.join('\n')));

  testWidgets('agent: morning edition', (tester) async {
    scene = 'member';
    SharedPreferences.setMockInitialValues({'access_token': 'demo', 'organization_id': 'org-demo'});
    await _mount(tester, const AgentScreen());
    await _settle(tester, rounds: 10);
    await _png(tester, 'phone-edition-1');
    await _scrollBy(tester, 560);
    await _png(tester, 'phone-edition-2');
    await _scrollBy(tester, 620);
    await _png(tester, 'phone-edition-3');
    await _teardown(tester);
  });

  testWidgets('agent: lead card', (tester) async {
    scene = 'lead';
    // Edition already read today: the thread opens at the newest message.
    final d = DateTime.now();
    final day = '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
    SharedPreferences.setMockInitialValues({'access_token': 'demo', 'organization_id': 'org-demo', 'agent_edition_seen_$day': true, 'assistant.editionSeen.$day': true});
    await _mount(tester, const AgentScreen());
    await _scrollBy(tester, 100000);
    await _png(tester, 'phone-lead');
    await _teardown(tester);
  });
}
