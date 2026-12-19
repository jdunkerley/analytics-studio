let rows, minimum;
self.onmessage = ({ data }) => {
	if (data.memory) {
		self.postMessage(rows.byteLength);
		return;
	}

	if (data.source) {
		const pattern = [data.first, 212, 161, 98];
		rows = new Float64Array(data.copies * 4);
		for (let i = 0; i < rows.length; i++) rows[i] = pattern[i % 4];
	}
	if (data.threshold) minimum = data.minimum;
	const result = {};
	if (data.filter) {
		if (data.column !== "Trips") {
			self.postMessage({ error: `Unknown filter column "${data.column}"` });
			return;
		}
		let count = 0;
		let total = 0;
		for (let i = 0; i < rows.length; i++) {
			if (rows[i] >= minimum) {
				count++;
				total += rows[i];
			}
		}
		result.count = count;
		result.total = total;
	}
	if (data.sibling) {
		let sum = 0;
		for (let i = 0; i < rows.length; i++) {
			const value = rows[i];
			if (data.costly) {
				for (let k = 0; k < 64; k++) sum += (value - k) * (value - k);
			} else sum += value * value;
		}
		result.sibling = sum;
	}
	self.postMessage(result);
};
