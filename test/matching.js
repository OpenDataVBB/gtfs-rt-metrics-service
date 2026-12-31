import {
	test,
} from 'node:test'
import {
	ok,
	deepStrictEqual,
} from 'node:assert/strict'
import {
	connectToTestGtfsDb,
} from './lib.js'
import {
	createDetermineTripsRtCoverage,
} from '../lib/matching.js'
import feedMsg1 from './fixtures/flix-2026-01-09T00-35-05+01-00.gtfs-rt.js'
import {
	stuSchedRelSkipped1,
} from './fixtures/flix-N1153-stu-sched-rel.gtfs-rt.js'

const VEHICLE_POSITION = 'vp'
const TRIP_UPDATE = 'tu'

const gtfsDb = await connectToTestGtfsDb('flix-2026-01-04.gtfs.duckdb')
const {
	determineTripsRtCoverage,
} = createDetermineTripsRtCoverage({
	gtfsDb,
	timeBufferBefore: 30 * 60 * 1000, // 30 minutes
	timeBufferAfter: 30 * 60 * 1000, // 30 minutes
	determineSTUCoverage: false,
})

test('correctly matches Flix 1 TripUpdate & 1 VehiclePosition with the same trip_id', async () => {
	const n1153TripId = 'N1153-1-0255012026-DO#AOS-00'

	const {
		activeSchedTripInstances,
		rtTripInstances,
		unmatchedRtTripInstances: _unmatchedRtTripInstances,
		unmatchedSchedTripInstances: _unmatchedSchedTripInstances,
	} = await determineTripsRtCoverage(feedMsg1)
	const unmatchedRtTripInstances = Array.from(_unmatchedRtTripInstances).toSorted()
	const unmatchedSchedTripInstances = Array.from(_unmatchedSchedTripInstances).toSorted()

	const n1153SchedEntry = activeSchedTripInstances.find(([{trip_id}]) => trip_id === n1153TripId)
	deepStrictEqual(
		unmatchedSchedTripInstances,
		activeSchedTripInstances
		.filter(e => e !== n1153SchedEntry),
	)

	const n1153RtTripInstances = rtTripInstances
	.filter(([tripDesc]) => tripDesc.trip_id === n1153TripId)
	const n1153VpRtEntry = n1153RtTripInstances.find(([{trip_id}, __, feedItemKind]) => trip_id === n1153TripId && feedItemKind === VEHICLE_POSITION)
	const n1153TuRtEntry = n1153RtTripInstances.find(([{trip_id}, __, feedItemKind]) => trip_id === n1153TripId && feedItemKind === TRIP_UPDATE)
	deepStrictEqual(
		unmatchedRtTripInstances,
		rtTripInstances
		.filter(e => ![
			n1153TuRtEntry,
			n1153VpRtEntry,
		].includes(e)),
	)
})

test('correctly computes skipped StopTimeUpdates', async () => {
	const {
		determineTripsRtCoverage: determineTripsRtCoverageWithSTUs,
	} = createDetermineTripsRtCoverage({
		gtfsDb,
		// todo: set to 0?
		timeBufferBefore: 30 * 60 * 1000, // 30 minutes
		timeBufferAfter: 30 * 60 * 1000, // 30 minutes
		determineSTUCoverage: true,
	})

	const n1153FeedEntity = stuSchedRelSkipped1.entity.find(e => e.id === 'N1153-stu-sched-rel-skipped-1')
	ok(n1153FeedEntity, 'precondition failed')
	const n1153TripId = n1153FeedEntity.trip_update.trip.trip_id
	ok(n1153TripId, 'precondition failed')
	const n1153StartDate = n1153FeedEntity.trip_update.trip.start_date
	ok(n1153StartDate, 'precondition failed')

	const {
		scheduleTripDescsByRtTripDesc,
		rtTripInstances,
		stopTimeUpdateMatchStatusByRtTripDesc,
		stopTimeMatchStatusBySchedTripDesc,
	} = await determineTripsRtCoverageWithSTUs(stuSchedRelSkipped1)

	const n1153RtTripDesc = rtTripInstances.find(([rtTripDesc]) => {
		return rtTripDesc.trip_id === n1153TripId && rtTripDesc.start_date === n1153StartDate
	})?.[0]
	const rtSTUsMatchStatus = stopTimeUpdateMatchStatusByRtTripDesc.get(n1153RtTripDesc)
	deepStrictEqual(
		rtSTUsMatchStatus,
		[
			true,
			true,
		],
		`RT StopTimeUpdates' match status with Schedule data is wrong`,
	)

	const n1153SchedTripDesc = scheduleTripDescsByRtTripDesc.get(n1153RtTripDesc)
	const schedSTsMatchStatus = stopTimeMatchStatusBySchedTripDesc.get(n1153SchedTripDesc)
	deepStrictEqual(
		schedSTsMatchStatus,
		[
			false,
			false,
			true, // stop_sequence 3
			false,
			false,
			false,
			false,
			false,
			false,
			true,  // stop_sequence 10
			false,
			false,
			false,
			false,
			false,
			false,
			false,
			false,
			false,
			false,
			false,
			false,
			false,
			false,
			false,
			false,
			false,
		],
		`Schedule stop_times' match status with RT data is wrong`,
	)
})

test('uses each TripUpdate and VehiclePosition time without changing the Schedule window', async () => {
	const update = stuSchedRelSkipped1.entity[0].trip_update
	// N1153 runs on the 8th and 10th. The feed is from the 10th but still
	// contains measurements from the previous run.
	const header = {timestamp: BigInt(Date.parse('2026-01-10T10:00Z') / 1000)}
	const today = {...update.trip, start_date: '20260110'}
	const entity = [
		{trip_update: update},
		{vehicle: {trip: update.trip, timestamp: update.timestamp}},
		{vehicle: {trip: today, timestamp: update.timestamp}},
		{trip_update: {...update, trip: today, timestamp: undefined}},
	]
	const {
		activeSchedTripInstances,
		unmatchedSchedTripInstances,
		rtTripInstances,
		scheduleTripDescsByRtTripDesc,
		stopTimeUpdateMatchStatusByRtTripDesc,
	} = await createDetermineTripsRtCoverage({
		gtfsDb,
		timeBufferBefore: 0,
		timeBufferAfter: 0,
		determineSTUCoverage: true,
	}).determineTripsRtCoverage({header, entity})

	deepStrictEqual(
		rtTripInstances.map(([desc]) => scheduleTripDescsByRtTripDesc.get(desc)?.start_date),
		['20260108', '20260108', undefined, '20260110'],
	)
	deepStrictEqual(stopTimeUpdateMatchStatusByRtTripDesc.get(rtTripInstances[0][0]), [true, true])
	const [current] = activeSchedTripInstances.filter(([trip]) => trip.trip_id === today.trip_id)
	ok(current)
	deepStrictEqual(current[0].start_date, '20260110')
	deepStrictEqual(unmatchedSchedTripInstances, activeSchedTripInstances.filter(trip => trip !== current))
	deepStrictEqual(activeSchedTripInstances.length, 2)
})

test('matches only within the item’s own time buffer, including both endpoints', async () => {
	const {trip} = stuSchedRelSkipped1.entity[0].trip_update
	// The Jan 8 instance runs from 02:55 UTC until Jan 9 at 15:25 UTC.
	const first = BigInt(Date.parse('2026-01-08T02:55Z') / 1000) - 30n * 60n
	const last = BigInt(Date.parse('2026-01-09T15:25Z') / 1000) + 30n * 60n
	const times = [first - 1n, first, last, last + 1n, undefined]
	const {rtTripInstances, unmatchedRtTripInstances} = await determineTripsRtCoverage({
		header: stuSchedRelSkipped1.header,
		entity: times.map(timestamp => ({vehicle: {trip, timestamp}})),
	})
	deepStrictEqual([...unmatchedRtTripInstances], [rtTripInstances[0], rtTripInstances[3]])
})
